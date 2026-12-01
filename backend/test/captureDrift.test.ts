import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { seedUserAndSession } from "./helpers/authedRequest";
import { captureRuns, captureSkippedMessages, gmailCredentials, transactions } from "../src/db/schema";
import { checkCaptureDrift, silenceThresholdDays } from "../src/services/captureDrift";
import { checkCaptureHealth } from "../src/services/watchdog";
import { karachiToday } from "../src/utils/karachiDate";

const DAY = 86_400_000;
const driftEnv = { ...env, RESEND_API_KEY: "k", NOTIFICATION_EMAIL: "owner@example.com", EMAIL_FROM: "NayaSpend <a@example.com>", ENV_NAME: "dev", APP_URL: "https://app.example.com" } as unknown as Parameters<typeof checkCaptureDrift>[1];

type Mail = { to: string; subject: string; text: string };
function mockResend(status = 200): Mail[] {
  const sent: Mail[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    sent.push({ to: body.to[0], subject: body.subject, text: body.text ?? "" });
    return new Response("{}", { status });
  }));
  return sent;
}

const daysAgo = (n: number, now = Date.now()) => karachiToday(now - n * DAY);
let userId: number;
beforeEach(async () => {
  vi.unstubAllGlobals();
  ({ userId } = await seedUserAndSession(drizzle(env.DB)));
});

async function seedRun(extra: Partial<typeof captureRuns.$inferInsert> = {}) {
  await drizzle(env.DB).insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: new Date().toISOString(), lastSuccessfulRun: new Date().toISOString(), ...extra });
}
async function seedRows(count: number, pending: number, dateFor: (i: number) => string = (i) => daysAgo(i % 10)) {
  const db = drizzle(env.DB);
  for (let i = 0; i < count; i++) {
    await db.insert(transactions).values({ userId, amount: -100, date: dateFor(i), vendorRaw: `v${i}`, vendorNormalized: `v${i}`, category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: i < pending ? "pending_review" : "committed", gmailMessageId: `g${userId}-${i}` });
  }
}
const memory = async () => JSON.parse((await drizzle(env.DB).select().from(captureRuns).where(eq(captureRuns.userId, userId)))[0].driftAlerts ?? "{}");

describe("review ratio rule", () => {
  test("half or more of at least 5 recent rows waiting in review emails the owner, then stays quiet for 3 days, then repeats", async () => {
    const sent = mockResend();
    await seedRun();
    await seedRows(6, 4);
    const now = Date.now();
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now)).sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.com", subject: expect.stringContaining(`user ${userId}`) });
    expect(sent[0].text).toContain("4 of the last 6");

    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now + DAY);
    expect(sent).toHaveLength(1);
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now + 4 * DAY);
    expect(sent).toHaveLength(2);
  });

  test("fewer than 5 rows is not drift even if all are pending", async () => {
    const sent = mockResend();
    await seedRun();
    await seedRows(4, 4);
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId)).findings).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  test("under half pending is not drift", async () => {
    const sent = mockResend();
    await seedRun();
    await seedRows(10, 4);
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId)).findings).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  test("a failed send records nothing, so the next run retries", async () => {
    mockResend(500);
    await seedRun();
    await seedRows(6, 6);
    const result = await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(result.sent).toBe(false);
    expect(await memory()).toEqual({});
    const sent = mockResend();
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(sent).toHaveLength(1);
  });

  test("a rule that recovers forgets its memory, so a recurrence is announced again", async () => {
    const sent = mockResend();
    await seedRun();
    await seedRows(6, 4);
    const now = Date.now();
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now);
    await drizzle(env.DB).update(transactions).set({ reviewStatus: "committed" }).where(eq(transactions.userId, userId));
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now + DAY);
    expect(await memory()).toEqual({});
    await drizzle(env.DB).update(transactions).set({ reviewStatus: "pending_review" }).where(eq(transactions.userId, userId));
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now + 2 * DAY);
    expect(sent).toHaveLength(2);
  });
});

describe("silence rule", () => {
  test("threshold scales with the user's normal cadence, clamped to 3..14 days", () => {
    expect(silenceThresholdDays(6)).toBe(14);
    expect(silenceThresholdDays(45)).toBe(4);
    expect(silenceThresholdDays(200)).toBe(3);
  });

  test("a user who normally gets receipts and has had none for longer than 4x their gap is reported", async () => {
    const sent = mockResend();
    const now = Date.now();
    await seedRun({ lastReceiptAt: new Date(now - 20 * DAY).toISOString() });
    await seedRows(30, 0, (i) => daysAgo(21 + (i % 20), now)); // ~30 receipts before the quiet stretch -> threshold 6 days
    const result = await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now);
    expect(result.sent).toBe(true);
    expect(sent[0].text).toContain("No NayaPay receipt for 20 days");
  });

  test("a recent receipt, a low-volume user, or a broken job is not silence", async () => {
    const sent = mockResend();
    const now = Date.now();
    await seedRun({ lastReceiptAt: new Date(now - 1 * DAY).toISOString() });
    await seedRows(30, 0, (i) => daysAgo(2 + (i % 20), now));
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now)).findings).toEqual([]);

    await drizzle(env.DB).update(captureRuns).set({ lastReceiptAt: new Date(now - 30 * DAY).toISOString(), runStatus: "api_call_failed" }).where(eq(captureRuns.userId, userId));
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now)).findings).toEqual([]); // job failure is the watchdog's alert
    expect(sent).toHaveLength(0);
  });

  test("fewer than 6 receipts in 45 days never counts as a cadence", async () => {
    mockResend();
    const now = Date.now();
    await seedRun({ lastReceiptAt: new Date(now - 30 * DAY).toISOString() });
    await seedRows(5, 0, (i) => daysAgo(30 + i, now));
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId, now)).findings).toEqual([]);
  });
});

describe("new-subject rule", () => {
  const skip = (id: string, key: string, extra: Partial<typeof captureSkippedMessages.$inferInsert> = {}) =>
    drizzle(env.DB).insert(captureSkippedMessages).values({ userId, gmailMessageId: id, reason: "unmatched_subject", subject: key, subjectKey: key, seenAt: new Date().toISOString(), ...extra });

  test("a never-seen subject shape is announced to the owner once, with its count", async () => {
    const sent = mockResend();
    await seedRun();
    await skip("a", "Payment successful");
    await skip("b", "Payment successful");
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId)).sent).toBe(true);
    expect(sent[0].text).toContain('"Payment successful" x2');
    const rows = await drizzle(env.DB).select().from(captureSkippedMessages);
    expect(rows.every((r) => r.ownerNotifiedAt)).toBe(true);

    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(sent).toHaveLength(1);
  });

  test("the same shape arriving again later is marked quietly, a different shape is announced", async () => {
    const sent = mockResend();
    await seedRun();
    await skip("a", "Payment successful");
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    await skip("b", "Payment successful");
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(sent).toHaveLength(1);
    await skip("c", "Refund processed");
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("Refund processed");
  });

  test("skip reasons other than unmatched_subject (failed attempts, bills) never alert", async () => {
    const sent = mockResend();
    await seedRun();
    await skip("a", "An online transaction of Rs.# failed", { reason: "failed_transaction" });
    await skip("b", "You've got a new bill from PTCL", { reason: "bill_notice" });
    await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(sent).toHaveLength(0);
  });

  test("simulated subject change: every receipt turns into an unmatched subject and the owner is told", async () => {
    const sent = mockResend();
    await seedRun();
    for (let i = 0; i < 4; i++) await skip(`new${i}`, "Payment successful");
    const result = await checkCaptureDrift(drizzle(env.DB), driftEnv, userId);
    expect(result.findings[0]).toContain("matched no known template");
    expect(sent).toHaveLength(1);
  });
});

describe("watchdog integration", () => {
  async function connect() {
    await drizzle(env.DB).insert(gmailCredentials).values({ userId, encryptedAccessToken: "f", encryptedRefreshToken: "f", expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  }

  test("a healthy run still gets the drift check", async () => {
    const sent = mockResend();
    await connect();
    await seedRun();
    await drizzle(env.DB).insert(captureSkippedMessages).values({ userId, gmailMessageId: "z", reason: "unmatched_subject", subject: "Payment successful", subjectKey: "Payment successful", seenAt: new Date().toISOString() });
    expect(await checkCaptureHealth(drizzle(env.DB), driftEnv, userId)).toEqual({ escalated: false });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain("drift");
  });

  test("a partial run is treated like a failure once it has gone 2 hours without a success", async () => {
    mockResend();
    await connect();
    await seedRun({ runStatus: "partial", errorType: "google_unavailable", lastSuccessfulRun: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    expect((await checkCaptureHealth(drizzle(env.DB), driftEnv, userId)).escalated).toBe(true);
  });

  test("a partial run right after a success is within the 2-run grace window", async () => {
    mockResend();
    await connect();
    await seedRun({ runStatus: "partial", errorType: "google_unavailable", lastSuccessfulRun: new Date(Date.now() - 30 * 60_000).toISOString() });
    expect((await checkCaptureDrift(drizzle(env.DB), driftEnv, userId)).findings).toEqual([]);
    expect((await checkCaptureHealth(drizzle(env.DB), driftEnv, userId)).escalated).toBe(false);
  });
});
