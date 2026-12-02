import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRoutes } from "../src/routes/capture";
import { captureRuns, gmailCredentials } from "../src/db/schema";
import { acquireCaptureLease, CAPTURE_LEASE_MS, releaseCaptureLease, withCaptureLease } from "../src/services/captureLease";
import { runCaptureScheduler } from "../src/services/captureScheduler";
import { GmailApiError, type GmailClient } from "../src/adapters/gmailClient";
import { encryptToken } from "../src/security";
import { seedUserAndSession } from "./helpers/authedRequest";

const testEnv = {
  ...env,
  GMAIL_CLIENT_ID: "a", GMAIL_CLIENT_SECRET: "b", GMAIL_REDIRECT_URI: "https://example.com/cb",
  RESEND_API_KEY: "test-resend-key", TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"),
  NOTIFICATION_EMAIL: "user@example.com", FRONTEND_BASE_URL: "https://frontend.example.com",
};
const db = () => drizzle(env.DB);

let userId: number;
let cookie: string;
beforeEach(async () => {
  ({ userId, cookie } = await seedUserAndSession(db()));
});

const leaseOf = async (owner = userId) => (await db().select().from(captureRuns).where(eq(captureRuns.userId, owner)))[0]?.leaseUntil ?? null;
const holdLease = async (owner = userId, until = new Date(Date.now() + 60_000).toISOString()) => {
  const [row] = await db().select().from(captureRuns).where(eq(captureRuns.userId, owner));
  if (row) await db().update(captureRuns).set({ leaseUntil: until }).where(eq(captureRuns.userId, owner));
  else await db().insert(captureRuns).values({ userId: owner, runStatus: "success", leaseUntil: until });
};
const queue = () => { const sent: unknown[] = []; return { sent, async send(m: unknown) { sent.push(m); } }; };
const idleClient = () => {
  const listMessages = vi.fn(async () => ({ messages: [] as { id: string }[] }));
  return { listMessages, getMessage: vi.fn(async () => { throw new Error("unused"); }) } satisfies GmailClient;
};
const connect = async () => db().insert(gmailCredentials).values({ userId,
  encryptedAccessToken: await encryptToken("real-token", testEnv.TOKEN_ENCRYPTION_KEY),
  encryptedRefreshToken: await encryptToken("real-refresh", testEnv.TOKEN_ENCRYPTION_KEY),
  expiresAt: new Date(Date.now() + 3600_000).toISOString(), gmailAddress: "sara.k@gmail.com" });
const post = (path: string) => captureRoutes.request(path, { method: "POST", headers: { Cookie: cookie } }, testEnv);

describe("the lease", () => {
  test("the first caller wins, a second is refused, and release frees it", async () => {
    expect(await acquireCaptureLease(db(), userId)).toBe(true);
    expect(await leaseOf()).not.toBeNull();
    expect(await acquireCaptureLease(db(), userId)).toBe(false);
    await releaseCaptureLease(db(), userId);
    expect(await leaseOf()).toBeNull();
    expect(await acquireCaptureLease(db(), userId)).toBe(true);
  });

  test("two claims made at the same moment cannot both win", async () => {
    const results = await Promise.all([acquireCaptureLease(db(), userId), acquireCaptureLease(db(), userId), acquireCaptureLease(db(), userId)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("an expired lease (a run that crashed) is taken over; a live one is not", async () => {
    const now = Date.now();
    await holdLease(userId, new Date(now + 1000).toISOString());
    expect(await acquireCaptureLease(db(), userId, now)).toBe(false);
    expect(await acquireCaptureLease(db(), userId, now + 2000)).toBe(true);
    expect(Date.parse((await leaseOf())!)).toBe(now + 2000 + CAPTURE_LEASE_MS);
  });

  test("it is per user: one user's lease never blocks another", async () => {
    const other = await seedUserAndSession(db());
    expect(await acquireCaptureLease(db(), userId)).toBe(true);
    expect(await acquireCaptureLease(db(), other.userId)).toBe(true);
    await releaseCaptureLease(db(), userId);
    expect(await leaseOf(other.userId)).not.toBeNull();
  });

  test("withCaptureLease skips the task when held, and releases even when the task throws", async () => {
    await holdLease();
    const task = vi.fn(async () => "done");
    expect(await withCaptureLease(db(), userId, task)).toEqual({ ran: false });
    expect(task).not.toHaveBeenCalled();
    await releaseCaptureLease(db(), userId);
    await expect(withCaptureLease(db(), userId, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await leaseOf()).toBeNull();
  });
});

describe("the hourly cron / queue (runCaptureScheduler)", () => {
  test("skips a user whose lease is held: Gmail is not called and nothing is recorded or retried", async () => {
    await holdLease();
    const client = idleClient();
    const q = queue();
    await runCaptureScheduler(db(), client, q, userId);
    expect(client.listMessages).not.toHaveBeenCalled();
    expect(q.sent).toHaveLength(0);
    const [run] = await db().select().from(captureRuns).where(eq(captureRuns.userId, userId));
    expect(run.lastAttemptedRun).toBeNull();
  });

  test("runs when free, and gives the lease back afterwards", async () => {
    const client = idleClient();
    await runCaptureScheduler(db(), client, queue(), userId);
    expect(client.listMessages).toHaveBeenCalled();
    expect(await leaseOf()).toBeNull();
  });

  test("gives the lease back after a failed run too", async () => {
    const failing: GmailClient = { listMessages: async () => { throw new GmailApiError(401, "auth_failure", "no"); }, getMessage: async () => { throw new Error("unused"); } };
    await runCaptureScheduler(db(), failing, queue(), userId);
    expect(await leaseOf()).toBeNull();
  });

  test("a second run started while the first is still inside Gmail is skipped", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow: GmailClient = { listMessages: vi.fn(async () => { await gate; return { messages: [] }; }), getMessage: async () => { throw new Error("unused"); } };
    const second = idleClient();
    const first = runCaptureScheduler(db(), slow, queue(), userId);
    await vi.waitFor(async () => { expect(slow.listMessages).toHaveBeenCalled(); });
    await runCaptureScheduler(db(), second, queue(), userId);
    expect(second.listMessages).not.toHaveBeenCalled();
    release();
    await first;
    expect(await leaseOf()).toBeNull();
  });
});

describe("POST /capture/check", () => {
  test("is refused with 429 while another run holds the lease, and does not call Gmail", async () => {
    await connect();
    await holdLease();
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const res = await post("/check");
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: "check_already_running", message: "A Gmail check is already running. Give it a minute, then try again." } });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await leaseOf()).not.toBeNull(); // the other run's lease is untouched
    vi.unstubAllGlobals();
  });

  test("runs when free, releases the lease, and a second check inside the minute is the existing too-soon 429", async () => {
    await connect();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 })));
    const first = await post("/check");
    expect(first.status).toBe(200);
    expect(await leaseOf()).toBeNull();
    const second = await post("/check");
    expect(second.status).toBe(429);
    expect(await second.json()).toMatchObject({ error: { code: "check_too_soon" } });
    expect(await leaseOf()).toBeNull(); // the refused check gave its lease back
    vi.unstubAllGlobals();
  });

  test("releases the lease when the sweep fails", async () => {
    await connect();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad" } }), { status: 500 })));
    const res = await post("/check");
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("failure");
    expect(await leaseOf()).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("POST /capture/backfill", () => {
  test("is refused with 429 while another run holds the lease, and does not call Gmail", async () => {
    await connect();
    await holdLease();
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const res = await post("/backfill");
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: "capture_busy" } });
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("runs when free and releases the lease; an expired lease does not block it", async () => {
    await connect();
    await holdLease(userId, new Date(Date.now() - 1000).toISOString());
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 })));
    const res = await post("/backfill");
    expect(res.status).toBe(200);
    expect(await leaseOf()).toBeNull();
    vi.unstubAllGlobals();
  });

  test("a check that overlaps a backfill is refused, and the reverse", async () => {
    await connect();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/users/me/messages?")) { started = true; await gate; }
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    }));
    const backfill = post("/backfill");
    await vi.waitFor(() => { expect(started).toBe(true); });
    expect((await post("/check")).status).toBe(429);
    expect((await post("/backfill")).status).toBe(429);
    release();
    expect((await backfill).status).toBe(200);
    expect(await leaseOf()).toBeNull();
    vi.unstubAllGlobals();
  });
});
