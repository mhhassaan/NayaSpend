import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { authGmailRoutes } from "../src/routes/authGmail";
import { authGoogleRoutes } from "../src/routes/authGoogle";
import { accountRoutes } from "../src/routes/account";
import { captureRoutes } from "../src/routes/capture";
import { captureRuns, gmailCredentials, transactions } from "../src/db/schema";
import { getGmailClient } from "../src/services/gmailCredentialStore";
import { encryptToken } from "../src/security";
import { seedUserAndSession } from "./helpers/authedRequest";

const testEnv = {
  ...env,
  GMAIL_CLIENT_ID: "test-client-id", GMAIL_CLIENT_SECRET: "test-client-secret",
  GMAIL_REDIRECT_URI: "https://example.com/auth/gmail/callback",
  RESEND_API_KEY: "test-resend-key", TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"),
  NOTIFICATION_EMAIL: "user@example.com", FRONTEND_BASE_URL: "https://frontend.example.com",
  CAPTURE_RETRY_QUEUE: { send: async () => {} } as unknown as Queue,
};
const db = () => drizzle(env.DB);

let userId: number;
let cookie: string;
beforeEach(async () => {
  ({ userId, cookie } = await seedUserAndSession(db()));
});

/** Google's token endpoint plus the Gmail profile, answered by URL. `profile: null` makes the profile call fail. */
function stubGoogle(profile: { emailAddress?: string } | null) {
  const fetchSpy = vi.fn(async (url: string) => {
    if (String(url).includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 }), { status: 200 });
    if (String(url).includes("/users/me/profile")) return profile ? new Response(JSON.stringify({ ...profile, historyId: "1" }), { status: 200 }) : new Response("{}", { status: 500 });
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

async function connect() {
  const start = await authGmailRoutes.request("/connect", { headers: { Cookie: cookie } }, testEnv);
  const state = new URL(start.headers.get("Location")!).searchParams.get("state")!;
  const nonce = start.headers.get("Set-Cookie")!.split(";")[0];
  return authGmailRoutes.request(`/callback?code=good&state=${encodeURIComponent(state)}`, { headers: { Cookie: `${cookie}; ${nonce}` } }, testEnv);
}

async function seedConnection(address: string | null) {
  await db().insert(gmailCredentials).values({
    userId, encryptedAccessToken: await encryptToken("old-access", testEnv.TOKEN_ENCRYPTION_KEY), encryptedRefreshToken: await encryptToken("old-refresh", testEnv.TOKEN_ENCRYPTION_KEY),
    expiresAt: "2099-01-01T00:00:00.000Z", connectedAt: "2026-11-01T00:00:00.000Z", gmailAddress: address,
  });
}

const CAPTURED = {
  runStatus: "success", lastAttemptedRun: "2026-11-20T10:00:00.000Z", lastSuccessfulRun: "2026-11-20T10:00:00.000Z",
  backfillPageToken: "page-7", backfillCompletedAt: "2026-11-10T00:00:00.000Z", sweepAfter: "2026-11-19T10:00:00.000Z",
  lastReceiptAt: "2026-11-19T08:00:00.000Z", lastRunScanned: 4, lastRunCommitted: 2, lastRunQuarantined: 1, lastRunSkipped: 1, lastRunFetchFailed: 0,
  lastAlertKey: "api_call_failed:token_revoked", lastAlertedAt: "2026-11-15T00:00:00.000Z", driftAlerts: "{\"silence\":\"2026-11-16T00:00:00.000Z\"}",
  leaseUntil: "2099-01-01T00:00:00.000Z",
} as const;
const seedCapture = async () => {
  await db().insert(captureRuns).values({ userId, ...CAPTURED });
  await db().insert(transactions).values({ userId, amount: -100, date: "2026-11-19", vendorRaw: "Kept", vendorNormalized: "kept", source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: "old-mailbox-msg" });
};
const run = async () => (await db().select().from(captureRuns).where(eq(captureRuns.userId, userId)))[0];
const credentials = async () => (await db().select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId)))[0];

describe("Gmail connect remembers the mailbox", () => {
  test("a first connection stores the address (lower-cased) and starts no reset", async () => {
    stubGoogle({ emailAddress: "Sara.K@Gmail.com" });
    const res = await connect();
    expect(res.headers.get("Location")).toBe("https://frontend.example.com/capture-health?connected=1");
    expect((await credentials()).gmailAddress).toBe("sara.k@gmail.com");
  });

  test("reconnecting the SAME address keeps the capture state and the captured rows", async () => {
    await seedConnection("sara.k@gmail.com");
    await seedCapture();
    stubGoogle({ emailAddress: "SARA.K@gmail.com" });
    await connect();
    expect(await run()).toMatchObject(CAPTURED);
    expect(await db().select().from(transactions)).toHaveLength(1);
    expect((await credentials()).gmailAddress).toBe("sara.k@gmail.com");
  });

  test("reconnecting a DIFFERENT address resets the capture state, keeps captured rows and the lease, and stores the new address", async () => {
    await seedConnection("sara.k@gmail.com");
    await seedCapture();
    stubGoogle({ emailAddress: "someone.else@gmail.com" });
    await connect();
    expect(await run()).toMatchObject({
      runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null, errorDetail: null,
      backfillPageToken: null, backfillCompletedAt: null, pollingHistoryId: null, sweepAfter: null, lastReceiptAt: null,
      lastRunScanned: null, lastRunCommitted: null, lastRunQuarantined: null, lastRunSkipped: null, lastRunFetchFailed: null,
      lastAlertKey: null, lastAlertedAt: null, driftAlerts: null,
      leaseUntil: CAPTURED.leaseUntil, // a run in flight keeps its lease
    });
    expect(await db().select().from(transactions)).toHaveLength(1);
    expect((await credentials()).gmailAddress).toBe("someone.else@gmail.com");
  });

  test("a connection whose address was never known is filled in without a reset", async () => {
    await seedConnection(null);
    await seedCapture();
    stubGoogle({ emailAddress: "someone.else@gmail.com" });
    await connect();
    expect(await run()).toMatchObject(CAPTURED);
    expect((await credentials()).gmailAddress).toBe("someone.else@gmail.com");
  });

  test("if Google will not say, the connection still succeeds, the old address stays and nothing is reset", async () => {
    await seedConnection("sara.k@gmail.com");
    await seedCapture();
    stubGoogle(null);
    const res = await connect();
    expect(res.headers.get("Location")).toBe("https://frontend.example.com/capture-health?connected=1");
    expect(await run()).toMatchObject(CAPTURED);
    expect((await credentials()).gmailAddress).toBe("sara.k@gmail.com");
  });

  test("another user's capture state is never reset", async () => {
    const other = await seedUserAndSession(db());
    await db().insert(captureRuns).values({ userId: other.userId, ...CAPTURED });
    await seedConnection("sara.k@gmail.com");
    await seedCapture();
    stubGoogle({ emailAddress: "someone.else@gmail.com" });
    await connect();
    const [theirs] = await db().select().from(captureRuns).where(eq(captureRuns.userId, other.userId));
    expect(theirs).toMatchObject(CAPTURED);
  });
});

describe("the address is exposed on the APIs", () => {
  test("GET /account gmail.address, GET /capture/health gmailAddress and GET /auth/google/me gmailAddress", async () => {
    await seedConnection("sara.k@gmail.com");
    const account = await (await accountRoutes.request("/", { headers: { Cookie: cookie } }, env)).json() as { gmail: { address: string | null } };
    expect(account.gmail.address).toBe("sara.k@gmail.com");
    const health = await (await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv)).json() as { gmailAddress: string | null };
    expect(health.gmailAddress).toBe("sara.k@gmail.com");
    await db().insert(captureRuns).values({ userId, runStatus: "success" });
    expect(((await (await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv)).json()) as { gmailAddress: string | null }).gmailAddress).toBe("sara.k@gmail.com");
    const me = await (await authGoogleRoutes.request("/me", { headers: { Cookie: cookie } }, testEnv)).json() as { id: number; email: string; gmailAddress: string | null };
    expect(me).toMatchObject({ id: userId, gmailAddress: "sara.k@gmail.com" });
  });

  test("all three say null when Gmail is not connected or the address is not known yet", async () => {
    const account = await (await accountRoutes.request("/", { headers: { Cookie: cookie } }, env)).json() as { gmail: { address: string | null } };
    expect(account.gmail.address).toBeNull();
    expect(((await (await authGoogleRoutes.request("/me", { headers: { Cookie: cookie } }, testEnv)).json()) as { gmailAddress: null }).gmailAddress).toBeNull();
    await seedConnection(null);
    expect(((await (await captureRoutes.request("/health", { headers: { Cookie: cookie } }, testEnv)).json()) as { gmailAddress: null }).gmailAddress).toBeNull();
  });

  test("another user's address is never shown", async () => {
    const other = await seedUserAndSession(db());
    await db().insert(gmailCredentials).values({ userId: other.userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "2099-01-01T00:00:00.000Z", gmailAddress: "other@gmail.com" });
    const me = await (await authGoogleRoutes.request("/me", { headers: { Cookie: cookie } }, testEnv)).json() as { gmailAddress: null };
    expect(me.gmailAddress).toBeNull();
  });
});

describe("disconnect", () => {
  test("clears the capture cursor (so the next mailbox is read from scratch) and keeps captured rows", async () => {
    await seedConnection("sara.k@gmail.com");
    await seedCapture();
    const res = await accountRoutes.request("/gmail/disconnect", { method: "POST", headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(204);
    expect(await db().select().from(gmailCredentials)).toHaveLength(0);
    expect(await run()).toMatchObject({ runStatus: "job_did_not_run", backfillCompletedAt: null, backfillPageToken: null, sweepAfter: null, lastReceiptAt: null, lastSuccessfulRun: null });
    expect(await db().select().from(transactions)).toHaveLength(1);
  });
});

describe("an address learned later (connections made before the column existed)", () => {
  test("getGmailClient fills it in once, from the token it is about to use, without a reset", async () => {
    await seedConnection(null);
    await seedCapture();
    const spy = stubGoogle({ emailAddress: "Sara.K@gmail.com" });
    await getGmailClient(db(), testEnv, userId);
    expect((await credentials()).gmailAddress).toBe("sara.k@gmail.com");
    expect(spy).toHaveBeenCalledTimes(1);
    await getGmailClient(db(), testEnv, userId); // known now: no further profile call
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await run()).toMatchObject(CAPTURED);
  });

  test("a failed profile call never blocks capture and is retried next time", async () => {
    await seedConnection(null);
    stubGoogle(null);
    expect(await getGmailClient(db(), testEnv, userId)).not.toBeNull();
    expect((await credentials()).gmailAddress).toBeNull();
  });
});
