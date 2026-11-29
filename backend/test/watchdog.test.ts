import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRuns, gmailCredentials, users } from "../src/db/schema";
import { savePreferences } from "../src/services/notificationPreferences";
import { checkCaptureHealth, reasonFor } from "../src/services/watchdog";

type Sent = { to: string; subject: string; template: string; vars: Record<string, string | number>; from: string };

async function connectGmail(db: ReturnType<typeof drizzle>, forUser = userId) {
  await db.insert(gmailCredentials).values({ userId: forUser,
    encryptedAccessToken: "fake",
    encryptedRefreshToken: "fake",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
}

const testEnv = {
  ...env,
  GMAIL_CLIENT_ID: "a",
  GMAIL_CLIENT_SECRET: "b",
  GMAIL_REDIRECT_URI: "https://example.com/cb",
  RESEND_API_KEY: "test-resend-key",
  TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"),
  NOTIFICATION_EMAIL: "owner@example.com",
  EMAIL_FROM: "NayaSpend <alerts@example.com>",
  APP_URL: "https://app.example.com",
  ENV_NAME: "dev",
};

/** Stubs fetch as Resend and records every email request in order. */
function mockResend(status = 200): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    sent.push({ to: body.to[0], subject: body.subject, template: body.template?.id, vars: body.template?.variables ?? {}, from: body.from });
    return new Response("{}", { status });
  }));
  return sent;
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

let userId: number;
let userEmail: string;
beforeEach(async () => {
  const db = drizzle(env.DB);
  ({ userId } = await seedUserAndSession(db));
  [{ email: userEmail }] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
});

async function seedFailure(errorType: string | null, extra: Partial<typeof captureRuns.$inferInsert> = {}) {
  const db = drizzle(env.DB);
  await connectGmail(db);
  await db.insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType, lastAttemptedRun: hoursAgo(2), lastSuccessfulRun: null, ...extra });
}

const runState = async () => (await drizzle(env.DB).select().from(captureRuns).where(eq(captureRuns.userId, userId)))[0];

describe("checkCaptureHealth", () => {
  test("no Gmail account connected yet is healthy, not escalated -- there is no job that should be running", async () => {
    const db = drizzle(env.DB);
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result.escalated).toBe(false);
    expect(sent).toHaveLength(0);
  });

  test("a successful run with zero new messages is healthy, not escalated", async () => {
    const db = drizzle(env.DB);
    await connectGmail(db);
    const now = new Date().toISOString();
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: now, lastSuccessfulRun: now });
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result.escalated).toBe(false);
    expect(sent).toHaveLength(0);
  });

  test("a recent single failure within the 2-run window is not yet escalated", async () => {
    const db = drizzle(env.DB);
    await connectGmail(db);
    const fortyMinutesAgo = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    await db.insert(captureRuns).values({ userId,
      runStatus: "api_call_failed",
      errorType: "network_timeout",
      lastAttemptedRun: fortyMinutesAgo,
      lastSuccessfulRun: fortyMinutesAgo,
    });
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result.escalated).toBe(false);
    expect(sent).toHaveLength(0);
  });

  test("a job that simply never ran (job_did_not_run, no lastSuccessfulRun ever) escalates to the owner only", async () => {
    const db = drizzle(env.DB);
    await connectGmail(db);
    await db.insert(captureRuns).values({ userId, runStatus: "job_did_not_run" });
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result).toEqual({ escalated: true, notified: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.com", template: "capture-problem-owner" });
    expect(sent[0].vars.FIX_STEPS).toContain("cron triggers");
    expect(sent[0].vars.FIX_STEPS).toContain("wrangler tail");
  });

  test("[C4] a stale 'success' row (the cron itself stopped firing) escalates even though runStatus looks healthy", async () => {
    const db = drizzle(env.DB);
    await connectGmail(db);
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: hoursAgo(3), lastSuccessfulRun: hoursAgo(3) });
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result.escalated).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].vars).toMatchObject({ ERROR_TYPE: "job_did_not_run", RUN_STATUS: "job_did_not_run", LAST_SUCCESSFUL_AGO: "3 h ago" });
    // The same stale state an hour later is the same problem, so it is not announced again.
    const again = await checkCaptureHealth(db, testEnv, userId);
    expect(again.escalated).toBe(true);
    expect(sent).toHaveLength(1);
  });

  test("[C4] a connected account with no capture_runs row at all (cron never fired even once) escalates", async () => {
    const db = drizzle(env.DB);
    await connectGmail(db);
    const sent = mockResend();

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result.escalated).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].vars.ERROR_TYPE).toBe("job_did_not_run");
    expect((await runState()).lastAlertKey).toBe("job_did_not_run:");
  });
});

describe("capture problem emails", () => {
  test("a user-fixable cause emails the user at their own address and the owner with the technical detail", async () => {
    await seedFailure("auth_failure", { errorDetail: "HTTP 401" });
    const sent = mockResend();

    const result = await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(result).toEqual({ escalated: true, notified: true });
    expect(sent).toHaveLength(2);
    const [user, owner] = sent;
    expect(user).toMatchObject({ to: userEmail, template: "capture-problem-user", from: "NayaSpend <alerts@example.com>" });
    expect(user.subject).toContain("Gmail access expired");
    expect(user.vars).toMatchObject({ DISPLAY_NAME: "Test", BUTTON_LABEL: "Reconnect Gmail", APP_URL: "https://app.example.com", LAST_WORKED: "not yet" });
    expect(owner).toMatchObject({ to: "owner@example.com", template: "capture-problem-owner" });
    expect(owner.subject).toBe(`[dev] Gmail capture: auth_failure for user ${userId}`);
    expect(owner.vars).toMatchObject({
      ENV: "dev", USER_ID: userId, ERROR_TYPE: "auth_failure", RUN_STATUS: "api_call_failed", ERROR_DETAIL: "HTTP 401",
      LAST_SUCCESSFUL: "never", LAST_SUCCESSFUL_AGO: "never",
    });
    expect(String(owner.vars.USER_EMAIL_MASKED)).toMatch(/^.{2}\*\*\*@example\.com$/);
    expect(String(owner.vars.USER_EMAIL_MASKED)).not.toContain(userEmail);
    expect(owner.vars.USER_NOTIFIED).toMatch(/^Yes/);
  });

  test("the real known case: token refresh 400 / invalid_grant tells the user to reconnect and the owner about the Testing-mode consent screen", async () => {
    await seedFailure("token_revoked", { errorDetail: "invalid_grant: Token has been expired or revoked.", lastSuccessfulRun: hoursAgo(26 * 7) });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    const [user, owner] = sent;
    expect(user.to).toBe(userEmail);
    expect(user.vars.WHAT_HAPPENED).toContain("stopped accepting");
    expect(user.vars.FIX_TEXT).toContain("Reconnect Gmail");
    expect(owner.vars.ERROR_TYPE).toBe("token_revoked");
    expect(owner.vars.CAUSE).toContain("invalid_grant");
    expect(owner.vars.ERROR_DETAIL).toBe("invalid_grant: Token has been expired or revoked.");
    expect(owner.vars.FIX_STEPS).toContain("Testing mode");
    expect(owner.vars.FIX_STEPS).toContain("7 days");
    expect(owner.vars.LAST_SUCCESSFUL_AGO).toBe("8 days ago");
  });

  test("an auth error from before a reconnect is not alerted; a fresh one is", async () => {
    await seedFailure("token_revoked", { errorDetail: "invalid_grant: expired", lastAttemptedRun: hoursAgo(30), lastSuccessfulRun: hoursAgo(200) });
    await drizzle(env.DB).update(gmailCredentials).set({ connectedAt: hoursAgo(0.5) });
    const sent = mockResend();
    expect(await checkCaptureHealth(drizzle(env.DB), testEnv, userId)).toEqual({ escalated: false });
    expect(sent).toHaveLength(0);

    await drizzle(env.DB).update(captureRuns).set({ lastAttemptedRun: hoursAgo(1) });
    await drizzle(env.DB).update(gmailCredentials).set({ connectedAt: hoursAgo(3) });
    const alerted = await checkCaptureHealth(drizzle(env.DB), testEnv, userId);
    expect(alerted.escalated).toBe(true);
    expect(sent.length).toBeGreaterThan(0);
  });

  test("a stale auth error still escalates as job_did_not_run once the normal threshold has passed since connecting", async () => {
    await seedFailure("token_revoked", { errorDetail: "invalid_grant", lastAttemptedRun: hoursAgo(30) });
    await drizzle(env.DB).update(gmailCredentials).set({ connectedAt: hoursAgo(3) });
    mockResend();
    expect((await checkCaptureHealth(drizzle(env.DB), testEnv, userId)).escalated).toBe(true);
    expect((await runState()).runStatus).toBe("job_did_not_run");
  });

  test("an older stored 'Gmail token refresh failed with status 400' detail is recognised as revoked access even when errorType is unknown", async () => {
    await seedFailure("unknown", { errorDetail: "Gmail token refresh failed with status 400" });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent).toHaveLength(2);
    expect(sent[0].template).toBe("capture-problem-user");
    expect(sent[1].vars.ERROR_TYPE).toBe("token_revoked");
    expect(sent[1].vars.FIX_STEPS).toContain("Testing mode");
  });

  test.each([
    ["client_misconfigured", "GMAIL_CLIENT_ID"],
    ["api_not_enabled", "Enable the Gmail API"],
  ])("%s is an app-side problem: only the owner is emailed", async (errorType, step) => {
    await seedFailure(errorType);
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.com", template: "capture-problem-owner" });
    expect(sent[0].vars.FIX_STEPS).toContain(step);
    expect(sent[0].vars.USER_NOTIFIED).toMatch(/^No - this is an app-side problem/);
  });

  test("a transient problem (rate limit) stays owner-only while capture worked within the last 24 hours", async () => {
    await seedFailure("rate_limit", { lastSuccessfulRun: hoursAgo(3) });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe("capture-problem-owner");
    expect(sent[0].vars.USER_NOTIFIED).toContain("24 hours");
  });

  test("a transient problem that has lasted 24 hours or more also reaches the user", async () => {
    await seedFailure("google_unavailable", { lastSuccessfulRun: hoursAgo(30) });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent.map(email => email.template)).toEqual(["capture-problem-user", "capture-problem-owner"]);
    expect(sent[0].subject).toBe("Gmail capture is delayed");
  });

  test("does not repeat within 24 hours for the same problem", async () => {
    await seedFailure("auth_failure");
    const sent = mockResend();
    const db = drizzle(env.DB);

    await checkCaptureHealth(db, testEnv, userId);
    expect(sent).toHaveLength(2);
    const state = await runState();
    expect(state.lastAlertKey).toBe("api_call_failed:auth_failure");
    expect(state.lastAlertedAt).toBeTruthy();

    for (let hour = 0; hour < 3; hour++) {
      const result = await checkCaptureHealth(db, testEnv, userId);
      expect(result).toEqual({ escalated: true, notified: false });
    }
    expect(sent).toHaveLength(2);
  });

  test("repeats once the 24 hours have passed", async () => {
    await seedFailure("auth_failure", { lastAlertKey: "api_call_failed:auth_failure", lastAlertedAt: hoursAgo(25) });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent).toHaveLength(2);
    expect(Date.now() - Date.parse((await runState()).lastAlertedAt as string)).toBeLessThan(60_000);
  });

  test("a different problem is announced immediately even inside the 24 hours", async () => {
    await seedFailure("auth_failure", { lastAlertKey: "api_call_failed:rate_limit", lastAlertedAt: hoursAgo(1) });
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent).toHaveLength(2);
    expect((await runState()).lastAlertKey).toBe("api_call_failed:auth_failure");
  });

  test("when the user turned capture problem emails off, only the owner is emailed", async () => {
    const db = drizzle(env.DB);
    await savePreferences(db, userId, { captureProblems: false });
    await seedFailure("token_revoked", { errorDetail: "invalid_grant" });
    const sent = mockResend();

    await checkCaptureHealth(db, testEnv, userId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.com", template: "capture-problem-owner" });
    expect(sent[0].vars.USER_NOTIFIED).toContain("turned off");
  });

  test("a failed send is not remembered, so the next hourly run tries again", async () => {
    await seedFailure("token_revoked");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockResend(500);
    const db = drizzle(env.DB);

    await checkCaptureHealth(db, testEnv, userId);
    expect((await runState()).lastAlertKey).toBeNull();

    const sent = mockResend();
    await checkCaptureHealth(db, testEnv, userId);
    expect(sent).toHaveLength(2);
    expect((await runState()).lastAlertKey).toBe("api_call_failed:token_revoked");
    log.mockRestore();
  });

  test("still emails the user when the owner address is not configured", async () => {
    await seedFailure("token_revoked");
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), { ...testEnv, NOTIFICATION_EMAIL: undefined }, userId);

    expect(sent.map(email => email.template)).toEqual(["capture-problem-user"]);
    log.mockRestore();
  });
});

describe("capture recovery emails", () => {
  async function seedRecovered(alertKey: string) {
    const db = drizzle(env.DB);
    await connectGmail(db);
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: hoursAgo(0.2), lastSuccessfulRun: hoursAgo(0.2), lastAlertKey: alertKey, lastAlertedAt: hoursAgo(5) });
  }

  test("sends the recovered emails once after a user-fixable alert, then clears the state", async () => {
    await seedRecovered("api_call_failed:token_revoked");
    const sent = mockResend();
    const db = drizzle(env.DB);

    const result = await checkCaptureHealth(db, testEnv, userId);

    expect(result).toEqual({ escalated: false });
    expect(sent.map(email => [email.to, email.template])).toEqual([[userEmail, "capture-recovered-user"], ["owner@example.com", "capture-recovered-owner"]]);
    expect(sent[1].subject).toBe(`[dev] Gmail capture recovered for user ${userId}`);
    expect(sent[1].vars).toMatchObject({ ENV: "dev", USER_ID: userId, PREVIOUS_PROBLEM: "token_revoked" });
    const state = await runState();
    expect(state.lastAlertKey).toBeNull();
    expect(state.lastAlertedAt).toBeNull();

    await checkCaptureHealth(db, testEnv, userId);
    expect(sent).toHaveLength(2);
  });

  test("an app-side problem recovers with an owner email only", async () => {
    await seedRecovered("api_call_failed:client_misconfigured");
    const sent = mockResend();

    await checkCaptureHealth(drizzle(env.DB), testEnv, userId);

    expect(sent.map(email => email.template)).toEqual(["capture-recovered-owner"]);
  });

  test("the user's recovery email respects their capture problem preference; the owner is still told", async () => {
    const db = drizzle(env.DB);
    await savePreferences(db, userId, { captureProblems: false });
    await seedRecovered("api_call_failed:auth_failure");
    const sent = mockResend();

    await checkCaptureHealth(db, testEnv, userId);

    expect(sent.map(email => email.template)).toEqual(["capture-recovered-owner"]);
  });
});

test("[Review Focus] watchdog compares only the requested user's credentials and capture state", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  await db.insert(gmailCredentials).values({ userId: other.userId, encryptedAccessToken: "fake", encryptedRefreshToken: "fake", expiresAt: new Date().toISOString() });
  await db.insert(captureRuns).values({ userId: other.userId, runStatus: "api_call_failed", errorType: "auth_failure" });
  const sent = mockResend();
  expect(await checkCaptureHealth(db, testEnv, userId)).toEqual({ escalated: false });
  expect(sent).toHaveLength(0);
  await connectGmail(db);
  const now = new Date().toISOString();
  await db.insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: now, lastSuccessfulRun: now });
  expect(await checkCaptureHealth(db, testEnv, userId)).toEqual({ escalated: false });
  expect(sent).toHaveLength(0);
});

test.each([
  ["token_revoked", "reconnect"], ["client_misconfigured", "app owner"],
  ["google_unavailable", "retry automatically"], ["network_timeout", "retry automatically"],
  ["rate_limit", "retry automatically"], ["quota_exceeded", "resets"],
  ["insufficient_permissions", "read email"], ["api_not_enabled", "Google Cloud"],
  ["message_fetch_failed", "backfill"], ["history_expired", "last backfill"], ["unknown", "app owner"],
])("watchdog names the action for %s", (errorType, action) => {
  expect(reasonFor({ runStatus: "api_call_failed", errorType })).toContain(action);
});
