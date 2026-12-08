import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, test } from "vitest";
import { subscriptions, transactions, cardAuthorizations } from "../src/db/schema";
import { addInterval, detectSubscriptions, inferInterval, refreshSubscriptions, subscriptionOverview, type Subscription } from "../src/services/subscriptionService";
import { subscriptionMerchantKey } from "../src/services/subscriptionVendors";
import { seedUserAndSession } from "./helpers/authedRequest";

const today = "2026-11-19";
function charge(vendor: string, date: string, amount = -100000, id = 1): typeof transactions.$inferSelect {
  return { id, userId: 1, amount, date, vendorRaw: vendor, vendorNormalized: vendor.toLowerCase(), category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, logoFileId: null, statementRowKey: null, suggestion: null, suggestionStatus: null, occurredAt: null };
}
function auth(merchant = "GitHub, Inc", authorizedOn = "2026-09-01", isHold = 0): typeof cardAuthorizations.$inferSelect {
  return { id: 1, userId: 1, gmailMessageId: "auth-1", merchantRaw: merchant, originalRaw: merchant, merchantNormalized: merchant.toLowerCase(), authorizedOn, isHold, phone: null, country: "US", cardLabel: "Visa Virtual-6548", createdAt: today };
}
function row(overrides: Partial<Subscription> = {}): Subscription {
  return { id: 1, userId: 1, merchantNormalized: "github", displayName: "GitHub", kind: "subscription", status: "active", amountCents: 100000, interval: "monthly", nextDueDate: "2026-11-23", lastChargedOn: "2026-10-23", firstSeenOn: "2026-09-01", trialEndsOn: null, source: "known_vendor", userLocked: 0, convertedFromTrial: 0, dismissedReason: null, createdAt: today, updatedAt: today, ...overrides };
}
describe("subscription detection", () => {
  test("known vendor single charge", () => {
    expect(detectSubscriptions([charge("Netflix", "2026-11-01")], [], [], 1, today)[0]).toMatchObject({ kind: "subscription", source: "known_vendor", interval: "monthly", amountCents: 100000, nextDueDate: "2026-12-01" });
  });
  test("three monthly charges predict next payment", () => {
    const charges = ["2026-09-17", "2026-10-18", "2026-11-18"].map((d, i) => charge("Acme", d, -100000 - i * 1000, i));
    expect(detectSubscriptions(charges, [], [], 1, today)[0]).toMatchObject({ source: "recurring", interval: "monthly", nextDueDate: "2026-12-18", amountCents: 102000 });
  });
  test.each(["Namecheap", "Namify Domains Inc", "NAME.COM", "GoDaddy"])("domain %s defaults yearly", vendor => {
    expect(detectSubscriptions([charge(vendor, "2026-11-01")], [], [], 1, today)[0]).toMatchObject({ interval: "yearly", nextDueDate: "2027-11-01" });
  });
  test("weekly recurrence", () => {
    expect(detectSubscriptions([charge("Acme", "2026-11-05"), charge("Acme", "2026-11-12")], [], [], 1, today)[0]).toMatchObject({ interval: "weekly", nextDueDate: today });
  });
  test("quarterly recurrence", () => {
    expect(detectSubscriptions([charge("Acme", "2026-08-18"), charge("Acme", "2026-11-18")], [], [], 1, today)[0]).toMatchObject({ interval: "quarterly", nextDueDate: "2027-02-18" });
  });
  test("pending review and deleted charges never feed detection", () => {
    expect(detectSubscriptions([{ ...charge("Netflix", today), reviewStatus: "pending_review" }, { ...charge("Spotify", today), deletedAt: today }], [], [], 1, today)).toEqual([]);
  });
  test("irregular amounts or gaps are not subscriptions", () => {
    expect(detectSubscriptions([charge("Acme", "2026-10-01"), charge("Acme", "2026-11-01", -200000)], [], [], 1, today)).toEqual([]);
    expect(inferInterval([charge("Acme", "2026-10-01"), charge("Acme", "2026-10-19")])).toBeNull();
  });
  test("trial from authorization with unknown amount and end", () => {
    const detected = detectSubscriptions([], [auth()], [], 1, today)[0];
    expect(detected).toMatchObject({ kind: "trial", status: "watching", source: "authorization", firstSeenOn: "2026-09-01", trialEndsOn: null });
    expect(detected.amountCents).toBeNull();
  });
  test("later recurring charge converts trial, retains first seen", () => {
    const prior = row({ kind: "trial", status: "watching", merchantNormalized: "acme", firstSeenOn: "2026-08-28" });
    expect(detectSubscriptions([charge("Acme", "2026-10-01"), charge("Acme", "2026-11-01")], [auth("Acme")], [prior], 1, today)[0])
      .toMatchObject({ kind: "subscription", convertedFromTrial: 1, firstSeenOn: "2026-08-28" });
  });
  test("conversion preserves the authorization date even when older charges exist", () => {
    const prior = row({ kind: "trial", status: "watching", firstSeenOn: "2026-09-01" });
    expect(detectSubscriptions([charge("GitHub", "2026-08-01"), charge("GitHub", "2026-11-01")], [auth()], [prior], 1, today)[0].firstSeenOn).toBe("2026-09-01");
  });
  test("one-off purchase ends trial", () => {
    expect(detectSubscriptions([charge("FOOD PANDA KARACHI", "2026-11-01")], [auth("FOOD PANDA KARACHI")], [], 1, today)[0]).toMatchObject({ status: "ended", dismissedReason: "charged_once" });
  });
  test("same-day purchases end a card-on-file trial", () => {
    expect(detectSubscriptions([charge("Acme", "2026-09-01")], [auth("Acme")], [], 1, today)[0].status).toBe("ended");
  });
  test.each(["Acme", "GitHub"])("%s charge before authorization leaves trial watching", vendor => {
    expect(detectSubscriptions([charge(vendor, "2026-08-01")], [auth(vendor)], [], 1, today)[0]).toMatchObject({ kind: "trial", status: "watching", firstSeenOn: "2026-09-01" });
  });
  test("temporary holds excluded", () => expect(detectSubscriptions([], [auth("GOOGLE TEMP HOLD", today, 1)], [], 1, today)).toEqual([]));
  test.each([{ userLocked: 1 }, { status: "dismissed" as const }])("protects edited or dismissed rows %j", overrides => {
    expect(detectSubscriptions([charge("GitHub", today)], [], [row(overrides)], 1, today)).toEqual([]);
  });
  test("stale subscriptions end while recently late remain active", () => {
    expect(detectSubscriptions([charge("Netflix", "2026-08-01")], [], [], 1, today)[0].status).toBe("ended");
    const detected = detectSubscriptions([charge("Netflix", "2026-10-01")], [], [], 1, today)[0];
    expect(detected.status).toBe("active");
    expect(subscriptionOverview([row({ nextDueDate: "2026-11-01" })], today).subscriptions[0].overdue).toBe(true);
  });
  test("normalizes charge and authorization aliases without matching ordinary delivery", () => {
    expect(subscriptionMerchantKey("GITHUB, INC.")).toBe(subscriptionMerchantKey("GitHub"));
    expect(detectSubscriptions([charge("Foodpanda", today)], [], [], 1, today)).toEqual([]);
  });
  test.each([
    ["2026-01-31", "monthly", "2026-02-28"], ["2026-03-31", "monthly", "2026-04-30"],
    ["2024-01-31", "monthly", "2024-02-29"], ["2024-02-29", "yearly", "2025-02-28"],
    ["2026-11-30", "quarterly", "2027-02-28"], ["2026-12-28", "weekly", "2027-01-04"],
  ] as const)("clamps %s + %s", (date, interval, expected) => expect(addInterval(date, interval)).toBe(expected));
  test("monthly equivalents, due summary and trial boundaries", () => {
    const rows = [row({ interval: "weekly", amountCents: 1200 }), row({ id: 2, interval: "quarterly", amountCents: 3600 }),
      row({ id: 3, interval: "yearly", amountCents: 12000 }), row({ id: 4, amountCents: 1000 }),
      row({ id: 5, kind: "trial", status: "watching", trialEndsOn: "2026-11-26" }), row({ id: 6, kind: "trial", status: "watching", trialEndsOn: "2026-11-18" }),
      row({ id: 7, status: "dismissed", amountCents: 999999 })];
    expect(subscriptionOverview(rows, today).summary).toMatchObject({ activeCount: 4, trialCount: 2, trialsEndingSoonCount: 1, monthlyEquivalentCents: 8400, dueNext7DaysCents: 17800,
      nextDue: { name: "GitHub", date: "2026-11-23", amountCents: 1200 } });
  });
  test("refresh persists idempotently and scopes evidence to one user", async () => {
    const db = drizzle(env.DB), a = await seedUserAndSession(db), b = await seedUserAndSession(db);
    const { id: _id, ...c } = charge("Netflix", "2026-11-01");
    await db.insert(transactions).values({ ...c, userId: a.userId });
    await refreshSubscriptions(db, b.userId, today);
    expect(await db.select().from(subscriptions)).toEqual([]);
    await refreshSubscriptions(db, a.userId, today);
    await refreshSubscriptions(db, a.userId, today);
    expect(await db.select().from(subscriptions)).toHaveLength(1);
  });
});
