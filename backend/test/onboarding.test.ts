import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { onboardingRoutes } from "../src/routes/onboarding";
import { bills, budgets, captureRuns, captureSkippedMessages, cardAuthorizations, gmailCredentials, subscriptions, transactions, users } from "../src/db/schema";
import { parseOnboarding, START_STATE } from "../src/services/onboarding";
import { seedUserAndSession } from "./helpers/authedRequest";

type State = { step: string; dismissed: boolean; hintsSeen: string[]; tipsOff: boolean; completedAt: string | null };
type Progress = {
  gmail: { connected: boolean; reading: boolean; running: boolean; failed: boolean; errorType: string | null };
  emails: number; purchases: number; bills: number; subscriptions: number; review: number;
  recent: { vendor: string; amount: number; kind: string; date: string }[];
};
const db = () => drizzle(env.DB);
const call = (path: string, cookie: string, init: RequestInit = {}) =>
  onboardingRoutes.request(path, { ...init, headers: { Cookie: cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } }, env);
const patch = (cookie: string, body: unknown) => call("/", cookie, { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) });
const get = async (cookie: string) => (await (await call("/", cookie)).json()) as State;
const progress = async (cookie: string) => (await (await call("/progress", cookie)).json()) as Progress;
const txn = (userId: number, over: Partial<typeof transactions.$inferInsert> = {}) => ({
  userId, amount: -125000, date: "2026-11-10", vendorRaw: "Kolachi", vendorNormalized: "kolachi", category: "Food",
  source: "gmail_email", provenance: "{}", reviewStatus: "committed", ...over,
});
const credentials = (userId: number, over: Partial<typeof gmailCredentials.$inferInsert> = {}) => ({
  userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "2099-01-01T00:00:00.000Z", connectedAt: "2026-11-02T00:00:00.000Z", ...over,
});

describe("onboarding routes", () => {
  let userId: number;
  let cookie: string;
  beforeEach(async () => { ({ userId, cookie } = await seedUserAndSession(db())); });

  test("every route needs a signed-in user", async () => {
    for (const [method, path] of [["GET", "/"], ["PATCH", "/"], ["GET", "/progress"]]) {
      const res = await onboardingRoutes.request(path, { method }, env);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  describe("GET /", () => {
    test("a new user starts at the welcome step, and that is saved so it cannot change later", async () => {
      expect(await get(cookie)).toEqual(START_STATE);
      const [row] = await db().select({ onboarding: users.onboarding }).from(users).where(eq(users.id, userId));
      expect(JSON.parse(row.onboarding!)).toEqual(START_STATE);
      // Gmail arriving afterwards must not flip a saved new-user state into "already complete".
      await db().insert(gmailCredentials).values(credentials(userId));
      expect((await get(cookie)).completedAt).toBeNull();
    });

    test("an existing user with Gmail connected is marked complete on first load", async () => {
      await db().insert(gmailCredentials).values(credentials(userId));
      const state = await get(cookie);
      expect(state.completedAt).not.toBeNull();
      expect(state.step).toBe("app");
      // Nothing to show them: no checklist card, no page hints.
      expect(state).toMatchObject({ dismissed: true, tipsOff: true, hintsSeen: [] });
    });

    test("an existing user with purchases is marked complete on first load", async () => {
      await db().insert(transactions).values(txn(userId, { source: "manual_missed" }));
      expect((await get(cookie)).completedAt).not.toBeNull();
    });

    test("an existing user with only a budget or a bill is also not shown the setup", async () => {
      await db().insert(budgets).values({ userId, category: "Food", limitAmount: 2500000, periodType: "monthly" });
      expect((await get(cookie)).completedAt).not.toBeNull();
      const other = await seedUserAndSession(db());
      await db().insert(bills).values({ userId: other.userId, vendor: "K-Electric", expectedAmount: 620000, expectedInterval: "monthly", nextDueDate: "2026-12-08" });
      expect((await get(other.cookie)).completedAt).not.toBeNull();
    });

    test("another user's data does not make a new user look existing", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(gmailCredentials).values(credentials(other.userId));
      await db().insert(transactions).values(txn(other.userId));
      expect((await get(cookie)).completedAt).toBeNull();
    });

    test("an unreadable saved value is treated as never saved", async () => {
      await db().update(users).set({ onboarding: "{not json" }).where(eq(users.id, userId));
      expect(await get(cookie)).toEqual(START_STATE);
      expect(parseOnboarding('["x"]')).toBeNull();
      expect(parseOnboarding(JSON.stringify({ step: "nope", hintsSeen: ["bills", "ghost", "bills"], dismissed: "yes" }))).toEqual({ ...START_STATE, hintsSeen: ["bills"] });
    });
  });

  describe("PATCH /", () => {
    test("saves the step, dismissals and tips, and returns the whole state", async () => {
      await get(cookie);
      const res = await patch(cookie, { step: "trust", dismissed: true, tipsOff: true });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ...START_STATE, step: "trust", dismissed: true, tipsOff: true });
      expect(await get(cookie)).toMatchObject({ step: "trust", dismissed: true, tipsOff: true });
    });

    test("hints are a union, so two devices never undo each other", async () => {
      await patch(cookie, { hintsSeen: ["dashboard"] });
      await patch(cookie, { hintsSeen: ["bills", "dashboard"] });
      expect((await get(cookie)).hintsSeen.sort()).toEqual(["bills", "dashboard"]);
    });

    test("completed stamps completedAt once and moves to the app step", async () => {
      const first = (await (await patch(cookie, { completed: true })).json()) as State;
      expect(first.step).toBe("app");
      expect(first.completedAt).not.toBeNull();
      const again = (await (await patch(cookie, { completed: true })).json()) as State;
      expect(again.completedAt).toBe(first.completedAt);
    });

    test.each([
      [{ step: "banana" }, /step must be one of/],
      [{ step: 3 }, /step must be one of/],
      [{ dismissed: "yes" }, /dismissed must be true or false/],
      [{ tipsOff: 1 }, /tipsOff must be true or false/],
      [{ hintsSeen: "bills" }, /hintsSeen must be a list/],
      [{ hintsSeen: ["bills", "unknown"] }, /hintsSeen must be a list/],
      [{ hintsSeen: ["dashboard", "transactions", "budgets", "bills", "subscriptions", "bills"] }, /hintsSeen must be a list/],
      [{ completed: false }, /completed can only be set to true/],
      [{ completedAt: "2020-01-01" }, /not a setup field/],
      [{ id: 1 }, /not a setup field/],
      [{}, /at least one setup field/],
    ])("rejects %j with a 400", async (body, message) => {
      const res = await patch(cookie, body);
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(message);
      expect(res.headers.get("X-Error-Code")).toBe("validation_failed");
    });

    test("rejects a body that is not a JSON object", async () => {
      for (const body of ["{oops", "[]", "null", "7"]) {
        const res = await patch(cookie, body);
        expect(res.status, body).toBe(400);
        expect(res.headers.get("X-Error-Code")).toBe("invalid_json");
      }
    });

    test("is scoped to the signed-in user", async () => {
      const other = await seedUserAndSession(db());
      await patch(cookie, { step: "reading", dismissed: true, hintsSeen: ["bills"] });
      expect(await get(other.cookie)).toEqual(START_STATE);
      await patch(other.cookie, { step: "app" });
      expect(await get(cookie)).toMatchObject({ step: "reading", dismissed: true, hintsSeen: ["bills"] });
    });
  });

  describe("GET /progress", () => {
    test("a user with nothing connected sees zeroes and no reading", async () => {
      expect(await progress(cookie)).toEqual({
        gmail: { connected: false, reading: false, running: false, failed: false, errorType: null },
        emails: 0, purchases: 0, bills: 0, subscriptions: 0, review: 0, recent: [],
      });
    });

    test("counts what the first read has found so far, newest purchases first", async () => {
      await db().insert(gmailCredentials).values(credentials(userId));
      await db().insert(captureRuns).values({ userId, runStatus: "job_did_not_run", lastAttemptedRun: "2026-11-02T00:01:00.000Z" });
      await db().insert(transactions).values([
        txn(userId, { vendorRaw: "Careem", amount: -62000, date: "2026-11-09", gmailMessageId: "m1" }),
        txn(userId, { vendorRaw: "Foodpanda", amount: -124000, date: "2026-11-10", gmailMessageId: "m2" }),
        txn(userId, { vendorRaw: "Salary", amount: 9000000, date: "2026-11-01", gmailMessageId: "m3" }),
        txn(userId, { vendorRaw: "Odd one", amount: 0, date: "2026-11-11", reviewStatus: "pending_review", gmailMessageId: "m4" }),
        txn(userId, { vendorRaw: "Gone", gmailMessageId: "m5", deletedAt: "2026-11-12T00:00:00.000Z" }),
        txn(userId, { vendorRaw: "By hand", source: "manual_missed", reviewStatus: "pending_review" }),
      ]);
      await db().insert(captureSkippedMessages).values({ userId, gmailMessageId: "s1", reason: "promo", subject: "Offer", subjectKey: "offer", seenAt: "2026-11-02T00:00:00.000Z" });
      await db().insert(cardAuthorizations).values({ userId, gmailMessageId: "a1", merchantRaw: "X", originalRaw: "X", merchantNormalized: "x", cardLabel: "Visa", authorizedOn: "2026-11-02", createdAt: "2026-11-02T00:00:00.000Z" });
      await db().insert(bills).values([
        { userId, vendor: "K-Electric", expectedAmount: 620000, expectedInterval: "monthly", nextDueDate: "2026-12-08", source: "email" },
        { userId, vendor: "Rent", expectedAmount: 5000000, expectedInterval: "monthly", nextDueDate: "2026-12-01" },
      ]);
      const sub = (merchant: string, status: "active" | "watching" | "ended" | "dismissed") => ({
        userId, merchantNormalized: merchant, displayName: merchant, kind: "subscription" as const, status, firstSeenOn: "2026-10-01", source: "known_vendor" as const, createdAt: "x", updatedAt: "x",
      });
      await db().insert(subscriptions).values([sub("netflix", "active"), sub("spotify", "watching"), sub("old", "ended"), sub("nope", "dismissed")]);

      const p = await progress(cookie);
      expect(p.gmail).toEqual({ connected: true, reading: true, running: false, failed: false, errorType: null });
      // 4 live gmail rows (committed or not) + 1 set aside + 1 card authorization; the deleted and the by-hand rows are not counted.
      expect(p.emails).toBe(4 + 1 + 1);
      expect(p.purchases).toBe(3);
      expect(p.bills).toBe(1);
      expect(p.subscriptions).toBe(2);
      expect(p.review).toBe(2);
      expect(p.recent).toEqual([
        { vendor: "Foodpanda", amount: 124000, kind: "spend", date: "2026-11-10" },
        { vendor: "Careem", amount: 62000, kind: "spend", date: "2026-11-09" },
        { vendor: "Salary", amount: 9000000, kind: "income", date: "2026-11-01" },
      ]);
    });

    test("reading ends when the backfill completes, and running follows the capture lease", async () => {
      await db().insert(gmailCredentials).values(credentials(userId));
      await db().insert(captureRuns).values({ userId, runStatus: "success", lastAttemptedRun: "2026-11-02T00:01:00.000Z", leaseUntil: "2099-01-01T00:00:00.000Z" });
      expect((await progress(cookie)).gmail).toMatchObject({ reading: true, running: true });
      await db().update(captureRuns).set({ backfillCompletedAt: "2026-11-02T00:05:00.000Z", leaseUntil: null }).where(eq(captureRuns.userId, userId));
      expect((await progress(cookie)).gmail).toMatchObject({ reading: false, running: false, failed: false });
    });

    test("a failure since connecting stops the read and names the reason; an older one does not count", async () => {
      await db().insert(gmailCredentials).values(credentials(userId));
      await db().insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant", lastAttemptedRun: "2026-11-01T00:00:00.000Z" });
      expect((await progress(cookie)).gmail).toMatchObject({ failed: false, reading: true, errorType: null });
      await db().update(captureRuns).set({ errorType: "google_unavailable", errorDetail: "503", lastAttemptedRun: "2026-11-03T00:00:00.000Z" }).where(eq(captureRuns.userId, userId));
      expect((await progress(cookie)).gmail).toMatchObject({ failed: true, reading: false, errorType: "google_unavailable" });
    });

    test("never counts another user's rows", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(gmailCredentials).values(credentials(other.userId));
      await db().insert(transactions).values(txn(other.userId, { gmailMessageId: "x1" }));
      await db().insert(bills).values({ userId: other.userId, vendor: "PTCL", expectedAmount: 349900, expectedInterval: "monthly", nextDueDate: "2026-12-12", source: "email" });
      const p = await progress(cookie);
      expect(p).toMatchObject({ emails: 0, purchases: 0, bills: 0, subscriptions: 0, review: 0, recent: [] });
      expect(p.gmail.connected).toBe(false);
    });
  });
});
