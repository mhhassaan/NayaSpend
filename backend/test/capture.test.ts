import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRoutes } from "../src/routes/capture";
import { captureRuns, gmailCredentials } from "../src/db/schema";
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
  expect(await res.json()).toEqual({ runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null, errorDetail: null, connectedAt: null, awaitingFirstCheck: false });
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
