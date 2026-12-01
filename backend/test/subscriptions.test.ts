import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { subscriptionsRoutes } from "../src/routes/subscriptions";
import { cardAuthorizations, subscriptions } from "../src/db/schema";
import { seedUserAndSession } from "./helpers/authedRequest";
import { getGmailClient } from "../src/services/gmailCredentialStore";
import type { GmailClient } from "../src/adapters/gmailClient";
import { authorizationEmail } from "./fixtures/cardAuthorizations";

vi.mock("../src/services/gmailCredentialStore", () => ({ getGmailClient: vi.fn() }));
const routeEnv = env as unknown as Parameters<typeof subscriptionsRoutes.request>[2];
describe("subscriptions routes", () => {
  let userId: number, cookie: string;
  beforeEach(async () => {
    ({ userId, cookie } = await seedUserAndSession(drizzle(env.DB)));
    vi.mocked(getGmailClient).mockReset();
  });
  function request(path = "/", method = "GET", body?: unknown, auth = cookie) {
    return subscriptionsRoutes.request(path, { method, headers: { Cookie: auth, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, routeEnv);
  }
  async function create(body: object = {}) {
    const res = await request("/", "POST", { name: "Netflix", amountCents: 120000, interval: "monthly", nextDueDate: "2026-11-23", ...body });
    expect(res.status).toBe(201);
    return res.json() as Promise<typeof subscriptions.$inferSelect>;
  }
  test.each([["/", "GET"], ["/", "POST"], ["/1", "PATCH"], ["/1", "DELETE"], ["/refresh", "POST"], ["/rescan", "POST"]])("auth required %s %s", async (path, method) => {
    expect((await request(path, method, method === "POST" || method === "PATCH" ? {} : undefined, "")).status).toBe(401);
  });
  test("create and list are user scoped; foreign patch and delete return 404", async () => {
    const own = await create(), other = await seedUserAndSession(drizzle(env.DB));
    const list = await (await request("/", "GET", undefined, other.cookie)).json() as { subscriptions: unknown[] };
    expect(list.subscriptions).toEqual([]);
    expect((await request(`/${own.id}`, "PATCH", { name: "stolen" }, other.cookie)).status).toBe(404);
    expect((await request(`/${own.id}`, "DELETE", undefined, other.cookie)).status).toBe(404);
    expect((await drizzle(env.DB).select().from(subscriptions))[0].userId).toBe(userId);
  });
  test.each([
    { amountCents: -1 }, { amountCents: 1.1 }, { amountCents: "100" }, { interval: "daily" }, { interval: ["monthly"] },
    { nextDueDate: "2026-02-31" }, { trialEndsOn: "not-a-date" }, { trialDays: 12 }, { trialDays: "7" },
    { kind: "hold" }, { status: "ended" }, { name: " " }, null, [],
  ])("rejects invalid input %j", async body => {
    const res = await request("/", "POST", body);
    expect(res.status).toBe(400);
  });
  test("PATCH validates dates and JSON bodies", async () => {
    const own = await create();
    expect((await request(`/${own.id}`, "PATCH", { nextDueDate: "2026-13-01" })).status).toBe(400);
    expect((await request(`/${own.id}`, "PATCH", {})).status).toBe(400);
    const malformed = await subscriptionsRoutes.request(`/${own.id}`, { method: "PATCH", headers: { Cookie: cookie }, body: "{" }, routeEnv);
    expect(malformed.status).toBe(400);
  });
  test.each(["abc", "0", "-1", "1.5"])("invalid id %s returns 400", async id => {
    expect((await request(`/${id}`, "PATCH", { name: "Changed" })).status).toBe(400);
    expect((await request(`/${id}`, "DELETE")).status).toBe(400);
  });
  test("user edits lock detection and trial length uses authorization date", async () => {
    const own = await create({ name: "GitHub", kind: "trial" });
    await drizzle(env.DB).insert(cardAuthorizations).values({ userId, gmailMessageId: "a", merchantRaw: "GitHub, Inc", originalRaw: "GitHub, Inc US", merchantNormalized: "github, inc", cardLabel: "Visa Virtual-6548", authorizedOn: "2026-11-02", createdAt: "2026-11-02" });
    const res = await request(`/${own.id}`, "PATCH", { trialDays: 14 });
    expect(await res.json()).toMatchObject({ trialEndsOn: "2026-11-16", userLocked: 1 });
    expect(await (await request(`/${own.id}`, "PATCH", { kind: "subscription" })).json()).toMatchObject({ kind: "subscription", status: "active", convertedFromTrial: 1 });
  });
  test("summary normalizes intervals and excludes dismissed rows", async () => {
    await create({ name: "Weekly", interval: "weekly", amountCents: 1200 });
    await create({ name: "Quarterly", interval: "quarterly", amountCents: 3600 });
    await create({ name: "Yearly", interval: "yearly", amountCents: 12000 });
    const dismissed = await create({ name: "Dismissed" });
    await request(`/${dismissed.id}`, "PATCH", { status: "dismissed" });
    const data = await (await request()).json() as { summary: { activeCount: number; monthlyEquivalentCents: number } };
    expect(data.summary).toMatchObject({ activeCount: 3, monthlyEquivalentCents: 7400 });
  });
  test("manual delete removes, detected delete dismisses and refresh never resurrects", async () => {
    const own = await create();
    await request(`/${own.id}`, "DELETE");
    expect(await drizzle(env.DB).select().from(subscriptions)).toEqual([]);
    const detected = await create({ name: "GitHub" });
    await drizzle(env.DB).update(subscriptions).set({ source: "authorization", userLocked: 0 }).where(eq(subscriptions.id, detected.id));
    expect((await request(`/${detected.id}`, "DELETE")).status).toBe(204);
    await request("/refresh", "POST");
    expect((await drizzle(env.DB).select().from(subscriptions))[0].status).toBe("dismissed");
  });
  test("duplicate manual merchant returns 409", async () => {
    await create();
    expect((await request("/", "POST", { name: "NETFLIX" })).status).toBe(409);
  });
  test("rescan returns paged results using fake Gmail only", async () => {
    const email = authorizationEmail();
    const client: GmailClient = { listMessages: vi.fn(async () => ({ messages: [{ id: email.id }], nextPageToken: "next" })), getMessage: async () => email,
      getCurrentHistoryId: async () => "100", listHistory: async () => ({ addedMessageIds: [], newHistoryId: "100" }) };
    vi.mocked(getGmailClient).mockResolvedValue(client);
    const res = await request("/rescan", "POST", { pageToken: "previous" });
    expect(await res.json()).toEqual({ fetched: 1, newAuthorizations: 1, nextPageToken: "next" });
    expect(client.listMessages).toHaveBeenCalledWith("previous", 50, 'from:nayapay.com subject:"Card Authorization"');
  });
  test("rescan handles disconnected Gmail and invalid tokens", async () => {
    vi.mocked(getGmailClient).mockResolvedValue(null);
    expect((await request("/rescan", "POST", {})).status).toBe(409);
    expect((await request("/rescan", "POST", { pageToken: 3 })).status).toBe(400);
  });
});
