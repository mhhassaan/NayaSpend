import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRoutes } from "../src/routes/capture";
import { captureRuns, gmailCredentials, transactions } from "../src/db/schema";
import { encryptToken } from "../src/security";

const testEnv = {
  ...env,
  GMAIL_CLIENT_ID: "a", GMAIL_CLIENT_SECRET: "b", GMAIL_REDIRECT_URI: "https://example.com/cb",
  RESEND_API_KEY: "test-resend-key", TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"),
  NOTIFICATION_EMAIL: "user@example.com", FRONTEND_BASE_URL: "https://frontend.example.com",
};

let userId: number;
let cookie: string;
beforeEach(async () => {
  ({ userId, cookie } = await seedUserAndSession(drizzle(env.DB)));
});

describe("capture routes", () => {
  test("GET /health returns the current capture_runs row", async () => {
    const db = drizzle(env.DB);
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastSuccessfulRun: new Date().toISOString() });

    const res = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { runStatus: string };
    expect(body.runStatus).toBe("success");
  });

  test("GET /health with no capture_runs row yet returns a healthy 'never run' shape, not a 404 or crash", async () => {
    const res = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);
    expect(res.status).toBe(200);
  });

  test("POST /backfill with no Gmail account connected returns 409, not a crash", async () => {
    const res = await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);
    expect(res.status).toBe(409);
  });

  test("POST /backfill with a connected account runs a backfill chunk", async () => {
    const db = drizzle(env.DB);
    await db.insert(gmailCredentials).values({ userId,
      encryptedAccessToken: await encryptToken("real-token", testEnv.TOKEN_ENCRYPTION_KEY),
      encryptedRefreshToken: await encryptToken("real-refresh", testEnv.TOKEN_ENCRYPTION_KEY),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [], historyId: "100" }), { status: 200 })));

    const res = await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);

    expect(res.status).toBe(200);
    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("success");
  });
});

test("[Review Focus] GET /health only returns the authenticated user's own capture_runs row", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  await db.insert(captureRuns).values({ userId: other.userId, runStatus: "api_call_failed", errorType: "auth_failure" });
  const res = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null, errorDetail: null, connectedAt: null, gmailAddress: null, awaitingFirstCheck: false, lastEmail: null });
});
test("[Review Focus] POST /backfill with no Gmail account connected for this user still returns 409 even if another user has one connected", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  await db.insert(gmailCredentials).values({ userId: other.userId, encryptedAccessToken: "other", encryptedRefreshToken: "other", expiresAt: "2099-01-01" });
  const res = await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);
  expect(res.status).toBe(409);
});

test("capture status exposes persisted error detail, and a successful backfill clears it", async () => {
  const db = drizzle(env.DB);
  await db.insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant: Token expired" });
  const failed = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);
  expect(await failed.json()).toMatchObject({ errorType: "token_revoked", errorDetail: "invalid_grant: Token expired" });
  await db.insert(gmailCredentials).values({ userId, encryptedAccessToken: await encryptToken("access", testEnv.TOKEN_ENCRYPTION_KEY), encryptedRefreshToken: await encryptToken("refresh", testEnv.TOKEN_ENCRYPTION_KEY), expiresAt: "2099-01-01" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ historyId: "100", messages: [] }))));
  await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);
  const success = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);
  expect(await success.json()).toMatchObject({ runStatus: "success", errorType: null, errorDetail: null });
  vi.unstubAllGlobals();
});

describe("reconnecting Gmail after an auth failure", () => {
  const before = "2026-11-01T00:00:00.000Z";
  const connectedAt = "2026-11-02T00:00:00.000Z";
  const connect = async (at: string | null) => drizzle(env.DB).insert(gmailCredentials).values({ userId, encryptedAccessToken: await encryptToken("access", testEnv.TOKEN_ENCRYPTION_KEY), encryptedRefreshToken: await encryptToken("refresh", testEnv.TOKEN_ENCRYPTION_KEY), expiresAt: "2099-01-01", connectedAt: at });
  const health = async () => (await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv)).json() as Promise<Record<string, unknown>>;

  test("GET /health nulls an auth error from before connected_at and says it is awaiting the first check", async () => {
    await connect(connectedAt);
    await drizzle(env.DB).insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant: expired", lastAttemptedRun: before });
    expect(await health()).toMatchObject({ errorType: null, errorDetail: null, connectedAt, awaitingFirstCheck: true });
  });

  test("GET /health keeps an auth error that is newer than connected_at", async () => {
    await connect(connectedAt);
    await drizzle(env.DB).insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant: expired", lastAttemptedRun: "2026-11-03T00:00:00.000Z" });
    expect(await health()).toMatchObject({ errorType: "token_revoked", errorDetail: "invalid_grant: expired", awaitingFirstCheck: false });
  });

  test("GET /health is awaiting the first check when connected but no run row exists, and not for a pre-column connection", async () => {
    await connect(connectedAt);
    expect(await health()).toMatchObject({ connectedAt, awaitingFirstCheck: true });
    await drizzle(env.DB).update(gmailCredentials).set({ connectedAt: null });
    expect(await health()).toMatchObject({ connectedAt: null, awaitingFirstCheck: false });
  });

  test("POST /backfill does not report a failure left over from before the request", async () => {
    await connect(connectedAt);
    await drizzle(env.DB).insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant", lastAttemptedRun: before, backfillCompletedAt: before });
    const res = await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("failure");
  });

  test("POST /backfill still reports a failure recorded by this very call", async () => {
    await connect(connectedAt);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad" } }), { status: 500 })));
    const res = await captureRoutes.request("/backfill", { method: "POST", headers: { Cookie: cookie } }, testEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("failure");
    vi.unstubAllGlobals();
  });
});

test("GET /health exposes the partial status, last receipt seen and the last sweep's counters", async () => {
  const db = drizzle(env.DB);
  await db.insert(captureRuns).values({ userId, runStatus: "partial", errorType: "rate_limit", lastReceiptAt: "2026-11-29T08:00:00.000Z", lastRunScanned: 4, lastRunCommitted: 2, lastRunQuarantined: 1, lastRunSkipped: 1, lastRunFetchFailed: 1 });
  const res = await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv);
  expect(await res.json()).toMatchObject({ runStatus: "partial", errorType: "rate_limit", lastReceiptAt: "2026-11-29T08:00:00.000Z", lastRunScanned: 4, lastRunCommitted: 2, lastRunQuarantined: 1, lastRunSkipped: 1, lastRunFetchFailed: 1 });
});

describe("GET /health lastEmail", () => {
  const prov = (receivedAt: string | null, kind = "spent") => JSON.stringify({ kind, ...(receivedAt ? { receivedAt } : {}) });
  const tx = (over: Partial<typeof transactions.$inferInsert>) => ({
    userId, amount: -217000, date: "2026-11-29", vendorRaw: "Foodpanda", vendorNormalized: "foodpanda", category: "Food & Dining",
    source: "gmail_email", provenance: "{}", reviewStatus: "committed", ...over,
  });
  const health = async () => (await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv)).json() as Promise<{ lastEmail: unknown }>;

  test("is the committed gmail_email row with the newest receivedAt, time and vendor from the same email", async () => {
    const db = drizzle(env.DB);
    // lastReceiptAt (an old backfill email) must no longer decide the time.
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastReceiptAt: "2026-08-26T09:35:00.000Z" });
    await db.insert(transactions).values([
      tx({ date: "2026-11-28", vendorRaw: "Older", gmailMessageId: "g1", provenance: prov("2026-11-28T05:00:00.000Z") }),
      tx({ gmailMessageId: "g2", provenance: prov("2026-11-29T09:14:00.000Z") }),
      // newer purchase date, but an older email than g2: arrival time decides.
      tx({ date: "2026-11-30", vendorRaw: "BackdatedLate", gmailMessageId: "g2b", provenance: prov("2026-11-29T01:00:00.000Z") }),
      tx({ date: "2026-12-01", vendorRaw: "Quarantined", amount: 0, reviewStatus: "pending_review", gmailMessageId: "g3", provenance: prov("2026-12-01T01:00:00.000Z") }),
      tx({ date: "2026-12-01", vendorRaw: "Deleted", deletedAt: "2026-11-30T00:00:00Z", gmailMessageId: "g4", provenance: prov("2026-12-01T02:00:00.000Z") }),
      tx({ date: "2026-12-01", vendorRaw: "Statement", source: "statement_import", statementRowKey: "s1", provenance: prov("2026-12-01T03:00:00.000Z") }),
    ]);
    expect((await health()).lastEmail).toEqual({ receivedAt: "2026-11-29T09:14:00.000Z", date: "2026-11-29", vendor: "Foodpanda", amount: 217000, kind: "spend", transfer: false });
  });

  test("a sent transfer is money out to a person; money in is income", async () => {
    const db = drizzle(env.DB);
    await db.insert(transactions).values(tx({ amount: -200000, vendorRaw: "Hamna Batool", category: "Transfers", gmailMessageId: "g7", provenance: prov("2026-11-26T09:35:00.000Z", "sent") }));
    expect((await health()).lastEmail).toMatchObject({ vendor: "Hamna Batool", amount: 200000, kind: "spend", transfer: true });
    await db.insert(transactions).values(tx({ amount: 250000, vendorRaw: "Sara Malik", category: "Transfers", gmailMessageId: "g8", provenance: prov("2026-11-27T09:35:00.000Z", "got") }));
    expect((await health()).lastEmail).toMatchObject({ vendor: "Sara Malik", amount: 250000, kind: "income", transfer: true, receivedAt: "2026-11-27T09:35:00.000Z" });
  });

  test("with no stored arrival time (old data) it returns the newest row by date and no time", async () => {
    const db = drizzle(env.DB);
    expect((await health()).lastEmail).toBeNull();
    await db.insert(captureRuns).values({ userId, runStatus: "success", lastReceiptAt: "2026-08-26T09:35:00.000Z" });
    await db.insert(transactions).values([
      tx({ date: "2026-11-20", vendorRaw: "Older", gmailMessageId: "g9" }),
      tx({ date: "2026-11-26", amount: -200000, vendorRaw: "Hamna Batool", category: "Transfers", gmailMessageId: "g10", provenance: "not json" }),
    ]);
    expect((await health()).lastEmail).toEqual({ receivedAt: null, date: "2026-11-26", vendor: "Hamna Batool", amount: 200000, kind: "spend", transfer: true });
  });

  test("never shows another user's email", async () => {
    const db = drizzle(env.DB);
    const other = await seedUserAndSession(db);
    await db.insert(captureRuns).values({ userId, runStatus: "success" });
    await db.insert(transactions).values(tx({ userId: other.userId, vendorRaw: "Secret", gmailMessageId: "g6" }));
    expect((await health()).lastEmail).toBeNull();
  });
});

describe("POST /check", () => {
  const connect = async () => {
    await drizzle(env.DB).insert(gmailCredentials).values({ userId,
      encryptedAccessToken: await encryptToken("real-token", testEnv.TOKEN_ENCRYPTION_KEY),
      encryptedRefreshToken: await encryptToken("real-refresh", testEnv.TOKEN_ENCRYPTION_KEY),
      expiresAt: "2099-01-01T00:00:00.000Z", gmailAddress: "sara.k@gmail.com", // known, so no profile lookup is mixed into the Gmail calls counted below
    });
  };
  const check = () => captureRoutes.request("/check", { method: "POST", headers: { Cookie: cookie } }, testEnv);

  test("409 when Gmail is not connected", async () => {
    expect((await check()).status).toBe(409);
  });

  test("runs the live sweep for the signed-in user, records the run and returns the summary", async () => {
    await connect();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await check();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "success", scanned: 0, committed: 0, quarantined: 0, skipped: 0, fetchFailed: 0 });
    const [run] = await drizzle(env.DB).select().from(captureRuns);
    expect(run).toMatchObject({ runStatus: "success", lastRunScanned: 0, lastRunCommitted: 0 });
    expect(run.sweepAfter).not.toBeNull();
    expect(String((fetchMock.mock.calls as unknown as [string][])[0]![0])).toContain("after%3A");
    vi.unstubAllGlobals();
  });

  test("a second check inside 60 seconds is a friendly 429 and does not touch Gmail", async () => {
    await connect();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await check()).status).toBe(200);
    const calls = fetchMock.mock.calls.length;
    const again = await check();
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ error: { code: "check_too_soon", message: expect.stringContaining("minute") } });
    expect(fetchMock.mock.calls.length).toBe(calls);
    // Once the minute is up it runs again.
    await drizzle(env.DB).update(captureRuns).set({ lastAttemptedRun: new Date(Date.now() - 61_000).toISOString() });
    expect((await check()).status).toBe(200);
    vi.unstubAllGlobals();
  });

  test("two overlapping checks: only one runs", async () => {
    await connect();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 })));
    const statuses = (await Promise.all([check(), check()])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429]);
    vi.unstubAllGlobals();
  });

  test("a Gmail failure is recorded on the run and reported in the body, not thrown", async () => {
    await connect();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Rate Limit Exceeded", errors: [{ reason: "rateLimitExceeded" }] } }), { status: 429 })));
    const res = await check();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "failed", failure: { code: expect.any(String) } });
    const [run] = await drizzle(env.DB).select().from(captureRuns);
    expect(run.runStatus).toBe("api_call_failed");
    vi.unstubAllGlobals();
  });

  test("only the signed-in user's run is touched", async () => {
    const db = drizzle(env.DB);
    const other = await seedUserAndSession(db);
    await db.insert(captureRuns).values({ userId: other.userId, runStatus: "job_did_not_run" });
    await connect();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 })));
    await check();
    const [theirs] = await db.select().from(captureRuns).where(eq(captureRuns.userId, other.userId));
    expect(theirs).toMatchObject({ runStatus: "job_did_not_run", lastAttemptedRun: null });
    vi.unstubAllGlobals();
  });
});
