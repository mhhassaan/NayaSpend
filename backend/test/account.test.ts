import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { accountRoutes, sessionHandle } from "../src/routes/account";
import {
  bills, budgets, captureRuns, categoryRules, gmailCredentials, notificationPreferences, sessions, transactions, userCategories, users,
} from "../src/db/schema";
import { createSession } from "../src/services/sessionStore";
import { evaluateBills } from "../src/services/billReminderTrigger";
import { getPreferences, isNotificationEnabled } from "../src/services/notificationPreferences";
import { seedUserAndSession } from "./helpers/authedRequest";

type Account = { profile: { id: number; displayName: string }; gmail: { status: string; errorType?: string | null; errorDetail?: string | null }; notifications: Record<string, boolean>; sessions: { handle: string; device: string; current: boolean }[]; rules: { id: number; vendor: string; category: string }[] };
const db = () => drizzle(env.DB);
const call = (path: string, cookie: string, init: RequestInit = {}) =>
  accountRoutes.request(path, { ...init, headers: { Cookie: cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } }, env);
const txn = (userId: number, over: Partial<typeof transactions.$inferInsert> = {}) => ({
  userId, amount: -125000, date: "2026-11-10", vendorRaw: "Kolachi", vendorNormalized: "kolachi", category: "Food",
  source: "manual_missed", provenance: "{}", reviewStatus: "committed", ...over,
});

describe("account routes", () => {
  let userId: number;
  let cookie: string;
  beforeEach(async () => {
    ({ userId, cookie } = await seedUserAndSession(db()));
  });

  test("every route requires a signed-in user", async () => {
    for (const [method, path] of [["GET", "/"], ["PATCH", "/notifications"], ["GET", "/export"], ["DELETE", "/data"], ["POST", "/gmail/disconnect"], ["POST", "/sessions/revoke-others"]]) {
      const res = await accountRoutes.request(path, { method }, env);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  describe("GET /", () => {
    test("returns profile, defaults, and never leaks a session token", async () => {
      const res = await call("/", cookie);
      expect(res.status).toBe(200);
      const body = await res.json() as Account;
      expect(body.profile).toMatchObject({ id: userId, displayName: "Test User" });
      expect(body.gmail.status).toBe("not_connected");
      expect(body.notifications).toEqual({ budgetAlerts: true, billReminders: true, captureProblems: true, trialCheckins: false });
      expect(body.sessions).toHaveLength(1);
      expect(body.sessions[0].current).toBe(true);
      const token = cookie.replace("session=", "");
      expect(JSON.stringify(body)).not.toContain(token);
      expect(body.sessions[0].handle).toBe(await sessionHandle(token));
    });

    test("an auth error from before connected_at is history (connected); a newer one needs_reconnect", async () => {
      await db().insert(gmailCredentials).values({ userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "2099-01-01T00:00:00.000Z", connectedAt: "2026-11-02T00:00:00.000Z" });
      await db().insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant", lastAttemptedRun: "2026-11-01T00:00:00.000Z" });
      expect(((await (await call("/", cookie)).json()) as Account).gmail).toMatchObject({ status: "connected", errorType: null, errorDetail: null });
      await db().update(captureRuns).set({ lastAttemptedRun: "2026-11-03T00:00:00.000Z" });
      expect(((await (await call("/", cookie)).json()) as Account).gmail).toMatchObject({ status: "needs_reconnect", errorType: "token_revoked" });
    });

    test("reports connected, and needs_reconnect with the saved reason", async () => {
      await db().insert(gmailCredentials).values({ userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
      expect(((await (await call("/", cookie)).json()) as Account).gmail.status).toBe("connected");
      await db().insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "token_revoked", errorDetail: "invalid_grant: Token has been expired or revoked." });
      const gmail = ((await (await call("/", cookie)).json()) as Account).gmail;
      expect(gmail).toMatchObject({ status: "needs_reconnect", errorType: "token_revoked", errorDetail: "invalid_grant: Token has been expired or revoked." });
    });

    test("a transient capture failure does not tell the user to reconnect", async () => {
      await db().insert(gmailCredentials).values({ userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
      await db().insert(captureRuns).values({ userId, runStatus: "api_call_failed", errorType: "google_unavailable" });
      expect(((await (await call("/", cookie)).json()) as Account).gmail.status).toBe("connected");
    });

    test("lists only this user's remembered categories, and hides expired sessions", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(categoryRules).values([{ userId, vendorNormalized: "kolachi", category: "Food" }, { userId: other.userId, vendorNormalized: "secret shop", category: "Shopping" }]);
      await db().insert(sessions).values({ id: "expired-token", userId, createdAt: "2020-01-01T00:00:00.000Z", expiresAt: "2020-02-01T00:00:00.000Z" });
      const body = await (await call("/", cookie)).json() as Account;
      expect(body.rules).toEqual([{ id: expect.any(Number), vendor: "kolachi", category: "Food" }]);
      expect(body.sessions).toHaveLength(1);
    });

    test("describes devices in plain words", async () => {
      await createSession(db(), userId, "Mozilla/5.0 (iPhone; CPU iPhone OS 17) AppleWebKit Safari/605");
      const devices = ((await (await call("/", cookie)).json()) as Account).sessions.map((s) => s.device);
      expect(devices).toContain("Safari on iPhone");
    });
  });

  describe("notification preferences", () => {
    test("PATCH saves, merges and returns the full set", async () => {
      const res = await call("/notifications", cookie, { method: "PATCH", body: JSON.stringify({ trialCheckins: true }) });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ budgetAlerts: true, billReminders: true, captureProblems: true, trialCheckins: true });
      await call("/notifications", cookie, { method: "PATCH", body: JSON.stringify({ billReminders: false }) });
      expect(await getPreferences(db(), userId)).toEqual({ budgetAlerts: true, billReminders: false, captureProblems: true, trialCheckins: true });
      expect(await db().select().from(notificationPreferences)).toHaveLength(1);
    });

    test.each([
      [{ nonsense: true }, /not a notification setting/],
      [{ budgetAlerts: "yes" }, /must be true or false/],
      [{}, /at least one/],
    ])("PATCH rejects %j with a specific message", async (payload, message) => {
      const res = await call("/notifications", cookie, { method: "PATCH", body: JSON.stringify(payload) });
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(message);
    });

    test("PATCH rejects a body that is not JSON", async () => {
      expect((await call("/notifications", cookie, { method: "PATCH", body: "nope" })).status).toBe(400);
    });

    test("a turned-off setting really stops the reminder from sending", async () => {
      const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
      await db().insert(bills).values({ userId, vendor: "PTCL", expectedAmount: 350000, expectedInterval: "monthly", nextDueDate: tomorrow });
      await call("/notifications", cookie, { method: "PATCH", body: JSON.stringify({ billReminders: false }) });
      expect(await isNotificationEnabled(db(), userId, "billReminders")).toBe(false);
      // No email config in this env: if the gate failed, sending would throw config_missing.
      await expect(evaluateBills(db(), {}, userId)).resolves.toEqual({ reminded: [] });
    });
  });

  describe("devices", () => {
    test("signs out another device by its handle, and refuses the current one", async () => {
      const other = await createSession(db(), userId, "Mozilla/5.0 (Android) Chrome/120");
      const handle = await sessionHandle(other.token);
      expect((await call(`/sessions/${handle}`, cookie, { method: "DELETE" })).status).toBe(204);
      expect(await db().select().from(sessions).where(eq(sessions.id, other.token))).toHaveLength(0);
      const currentHandle = await sessionHandle(cookie.replace("session=", ""));
      const refused = await call(`/sessions/${currentHandle}`, cookie, { method: "DELETE" });
      expect(refused.status).toBe(400);
      expect(await refused.text()).toMatch(/device you are using/);
    });

    test("unknown handles and other users' sessions are not found", async () => {
      expect((await call("/sessions/deadbeefdeadbeef", cookie, { method: "DELETE" })).status).toBe(404);
      const other = await seedUserAndSession(db());
      const theirHandle = await sessionHandle(other.cookie.replace("session=", ""));
      expect((await call(`/sessions/${theirHandle}`, cookie, { method: "DELETE" })).status).toBe(404);
      expect(await db().select().from(sessions).where(eq(sessions.userId, other.userId))).toHaveLength(1);
    });

    test("revoke-others keeps only the current session and reports how many", async () => {
      await createSession(db(), userId, "a"); await createSession(db(), userId, "b");
      const res = await call("/sessions/revoke-others", cookie, { method: "POST" });
      expect(await res.json()).toEqual({ signedOut: 2 });
      expect(await db().select().from(sessions).where(eq(sessions.userId, userId))).toHaveLength(1);
    });
  });

  describe("remembered categories", () => {
    test("deletes one of the user's own rules; someone else's is not found", async () => {
      const other = await seedUserAndSession(db());
      const [mine] = await db().insert(categoryRules).values({ userId, vendorNormalized: "kolachi", category: "Food" }).returning();
      const [theirs] = await db().insert(categoryRules).values({ userId: other.userId, vendorNormalized: "x", category: "Food" }).returning();
      expect((await call(`/rules/${theirs.id}`, cookie, { method: "DELETE" })).status).toBe(404);
      expect((await call(`/rules/${mine.id}`, cookie, { method: "DELETE" })).status).toBe(204);
      expect(await db().select().from(categoryRules).where(eq(categoryRules.userId, other.userId))).toHaveLength(1);
      expect((await call("/rules/abc", cookie, { method: "DELETE" })).status).toBe(404);
    });
  });

  describe("gmail disconnect", () => {
    test("says so plainly when nothing is connected", async () => {
      const res = await call("/gmail/disconnect", cookie, { method: "POST" });
      expect(res.status).toBe(409);
      expect(await res.text()).toMatch(/not connected/);
    });
    test("removes only this user's credentials", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(gmailCredentials).values([{ userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "x" }, { userId: other.userId, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "x" }]);
      expect((await call("/gmail/disconnect", cookie, { method: "POST" })).status).toBe(204);
      expect(await db().select().from(gmailCredentials)).toHaveLength(1);
    });
  });

  describe("export", () => {
    test("CSV has a header, PKR amounts, only this user's non-deleted rows, and neutralises formulas", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(transactions).values([
        txn(userId), txn(userId, { vendorRaw: '=HYPERLINK("http://evil")', vendorNormalized: "evil", amount: -5050 }),
        txn(userId, { vendorRaw: "Deleted", vendorNormalized: "deleted", deletedAt: "2026-11-11T00:00:00.000Z" }),
        txn(other.userId, { vendorRaw: "Someone else", vendorNormalized: "someone" }),
      ]);
      const res = await call("/export?format=csv", cookie);
      expect(res.headers.get("Content-Disposition")).toMatch(/attachment; filename="nayaspend-transactions-\d{4}-\d{2}-\d{2}\.csv"/);
      const text = await res.text();
      expect(text.split("\r\n")[0]).toBe("date,merchant,amount_pkr,category,source,review_status");
      expect(text).toContain("2026-11-10,Kolachi,-1250.00,Food,manual_missed,committed");
      expect(text).toContain(`"'=HYPERLINK(""http://evil"")"`);
      expect(text).not.toContain("Deleted");
      expect(text).not.toContain("Someone else");
    });
    test("JSON includes budgets, bills and rules and explains the amount unit", async () => {
      await db().insert(transactions).values(txn(userId));
      await db().insert(budgets).values({ userId, category: "Food", limitAmount: 600000, periodType: "monthly" });
      const body = await (await call("/export?format=json", cookie)).json() as { note: string; transactions: unknown[]; budgets: unknown[] };
      expect(body.note).toMatch(/paisa/);
      expect(body.transactions).toHaveLength(1);
      expect(body.budgets).toHaveLength(1);
    });
    test("rejects an unknown format", async () => {
      const res = await call("/export?format=xml", cookie);
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(/csv or json/);
    });
  });

  describe("delete my data", () => {
    test("needs the word DELETE", async () => {
      await db().insert(transactions).values(txn(userId));
      for (const payload of [{}, { confirm: "delete" }, { confirm: true }]) {
        const res = await call("/data", cookie, { method: "DELETE", body: JSON.stringify(payload) });
        expect(res.status).toBe(400);
        expect(await res.text()).toMatch(/Type DELETE/);
      }
      expect(await db().select().from(transactions).where(eq(transactions.userId, userId))).toHaveLength(1);
    });

    test("removes this user's data and Gmail link, and nothing of anyone else's, but keeps the account", async () => {
      const other = await seedUserAndSession(db());
      for (const u of [userId, other.userId]) {
        await db().insert(transactions).values(txn(u));
        await db().insert(budgets).values({ userId: u, category: "Food", limitAmount: 1000, periodType: "monthly" });
        await db().insert(categoryRules).values({ userId: u, vendorNormalized: "kolachi", category: "Food" });
        await db().insert(userCategories).values({ userId: u, name: "Ride sharing", icon: "car", color: "c1", createdAt: "2026-12-01T00:00:00Z" });
        await db().insert(gmailCredentials).values({ userId: u, encryptedAccessToken: "a", encryptedRefreshToken: "r", expiresAt: "x" });
      }
      const res = await call("/data", cookie, { method: "DELETE", body: JSON.stringify({ confirm: "DELETE" }) });
      expect(res.status).toBe(204);
      for (const [mine, theirs] of [
        [await db().select().from(transactions).where(eq(transactions.userId, userId)), await db().select().from(transactions).where(eq(transactions.userId, other.userId))],
        [await db().select().from(budgets).where(eq(budgets.userId, userId)), await db().select().from(budgets).where(eq(budgets.userId, other.userId))],
        [await db().select().from(categoryRules).where(eq(categoryRules.userId, userId)), await db().select().from(categoryRules).where(eq(categoryRules.userId, other.userId))],
        [await db().select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId)), await db().select().from(gmailCredentials).where(eq(gmailCredentials.userId, other.userId))],
        [await db().select().from(userCategories).where(eq(userCategories.userId, userId)), await db().select().from(userCategories).where(eq(userCategories.userId, other.userId))],
      ]) {
        expect(mine).toHaveLength(0);
        expect(theirs).toHaveLength(1);
      }
      expect(await db().select().from(users).where(eq(users.id, userId))).toHaveLength(1);
      expect((await call("/", cookie)).status).toBe(200);
    });
  });
});
