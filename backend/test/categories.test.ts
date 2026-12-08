import { env } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test } from "vitest";
import { budgets, categoryRules, transactions, userCategories } from "../src/db/schema";
import { categoriesRoutes } from "../src/routes/categories";
import { transactionsRoutes } from "../src/routes/transactions";
import { accountRoutes } from "../src/routes/account";
import { categorize } from "../src/services/categorizationEngine";
import { seedUserAndSession } from "./helpers/authedRequest";

const db = () => drizzle(env.DB);
const JSON_HEADERS = { "Content-Type": "application/json" };

async function tx(userId: number, over: Partial<typeof transactions.$inferInsert> = {}) {
  const [row] = await db().insert(transactions).values({
    userId, amount: -45000, date: "2026-12-01", vendorRaw: "Saif Ullah", vendorNormalized: "saif ullah", category: "Uncategorized",
    source: "gmail_email", provenance: "{}", reviewStatus: "committed", ...over,
  }).returning();
  return row;
}
const catOf = async (id: number) => (await db().select().from(transactions).where(eq(transactions.id, id)))[0].category;

describe("categories routes", () => {
  let userId: number;
  let cookie: string;
  const call = (path: string, init: RequestInit & { cookieOverride?: string } = {}) =>
    categoriesRoutes.request(path, { ...init, headers: { Cookie: init.cookieOverride ?? cookie, ...JSON_HEADERS, ...(init.headers ?? {}) } }, env);
  const post = (path: string, body: unknown, method = "POST") => call(path, { method, body: JSON.stringify(body) });
  const create = async (name = "Ride sharing", icon = "car", color = "c1") => (await (await post("/", { name, icon, color })).json()) as { id: number; name: string };

  beforeEach(async () => {
    ({ userId, cookie } = await seedUserAndSession(db()));
  });

  test("every route needs a signed-in user", async () => {
    for (const [method, path] of [["GET", "/"], ["POST", "/"], ["GET", "/rules"], ["PATCH", "/rules/1"], ["PATCH", "/1"], ["DELETE", "/1"]]) {
      expect((await categoriesRoutes.request(path, { method }, env)).status, `${method} ${path}`).toBe(401);
    }
  });

  describe("GET /", () => {
    test("lists the built-ins with a fixed look, then the user's own, with rule counts", async () => {
      await create();
      await db().insert(categoryRules).values([{ userId, vendorNormalized: "saif ullah", category: "Ride sharing" }, { userId, vendorNormalized: "dawaai", category: "Health" }]);
      const list = (await (await call("/")).json()) as { id: number | null; name: string; icon: string; color: string; builtin: boolean; rules: number }[];
      expect(list.filter((c) => c.builtin).map((c) => c.name)).toEqual(["Transfers", "Health", "Food & Dining", "Groceries", "Transport", "Utilities", "Uncategorized"]);
      expect(list.find((c) => c.name === "Health")).toMatchObject({ id: null, icon: "heart", color: "c3", rules: 1 });
      expect(list.at(-1)).toMatchObject({ name: "Ride sharing", builtin: false, icon: "car", color: "c1", rules: 1 });
    });
    test("does not show another user's categories", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(userCategories).values({ userId: other.userId, name: "Secret", icon: "car", color: "c1", createdAt: "x" });
      const list = (await (await call("/")).json()) as { name: string }[];
      expect(list.some((c) => c.name === "Secret")).toBe(false);
    });
  });

  describe("POST /", () => {
    test("creates a category, trimming the name", async () => {
      const res = await post("/", { name: "  Ride sharing ", icon: "car", color: "c6" });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ name: "Ride sharing", icon: "car", color: "c6", builtin: false });
    });
    test.each([
      ["a blank name", { name: "  ", icon: "car", color: "c1" }],
      ["a name over 24 characters", { name: "x".repeat(25), icon: "car", color: "c1" }],
      ["an icon off the list", { name: "A", icon: "skull", color: "c1" }],
      ["a colour off the palette", { name: "A", icon: "car", color: "c5" }],
      ["a colour that is not an id", { name: "A", icon: "car", color: "#ff0000" }],
    ])("refuses %s", async (_label, body) => {
      expect((await post("/", body)).status).toBe(400);
      expect(await db().select().from(userCategories).where(eq(userCategories.userId, userId))).toHaveLength(0);
    });
    test("refuses a name that clashes with a built-in or an existing one, ignoring case", async () => {
      await create();
      for (const name of ["health", "FOOD & dining", "ride SHARING"]) {
        const res = await post("/", { name, icon: "car", color: "c1" });
        expect(res.status, name).toBe(409);
        expect(await res.text()).toMatch(/already have one/);
      }
    });
    test("allows the same name for a different user", async () => {
      await create();
      const other = await seedUserAndSession(db());
      const res = await call("/", { method: "POST", cookieOverride: other.cookie, body: JSON.stringify({ name: "Ride sharing", icon: "car", color: "c1" }) });
      expect(res.status).toBe(201);
    });
    test("stops at 20 of the user's own", async () => {
      await db().insert(userCategories).values(Array.from({ length: 20 }, (_, i) => ({ userId, name: `Cat ${i}`, icon: "car", color: "c1", createdAt: "x" })));
      const res = await post("/", { name: "One more", icon: "car", color: "c1" });
      expect(res.status).toBe(409);
      expect(await res.text()).toMatch(/20 categories/);
    });
    test("rejects malformed JSON", async () => {
      expect((await call("/", { method: "POST", body: "nope" })).status).toBe(400);
    });
  });

  describe("PATCH /:id", () => {
    test("restyles without touching the payments", async () => {
      const c = await create();
      const t = await tx(userId, { category: "Ride sharing" });
      const res = await post(`/${c.id}`, { icon: "bus", color: "c2" }, "PATCH");
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ name: "Ride sharing", icon: "bus", color: "c2" });
      expect(await catOf(t.id)).toBe("Ride sharing");
    });

    test("a rename rewrites this user's transactions, budgets and rules, and nobody else's", async () => {
      const c = await create();
      const other = await seedUserAndSession(db());
      const mine = await tx(userId, { category: "Ride sharing" });
      const theirs = await tx(other.userId, { category: "Ride sharing" });
      await db().insert(budgets).values([{ userId, category: "Ride sharing", limitAmount: 500000, periodType: "monthly" }, { userId: other.userId, category: "Ride sharing", limitAmount: 1, periodType: "monthly" }]);
      await db().insert(categoryRules).values([{ userId, vendorNormalized: "saif ullah", category: "Ride sharing" }, { userId: other.userId, vendorNormalized: "saif ullah", category: "Ride sharing" }]);
      const res = await post(`/${c.id}`, { name: "Rides" }, "PATCH");
      expect(res.status).toBe(200);
      expect(await catOf(mine.id)).toBe("Rides");
      expect(await catOf(theirs.id)).toBe("Ride sharing");
      expect((await db().select().from(budgets).where(eq(budgets.userId, userId)))[0].category).toBe("Rides");
      expect((await db().select().from(budgets).where(eq(budgets.userId, other.userId)))[0].category).toBe("Ride sharing");
      expect((await db().select().from(categoryRules).where(eq(categoryRules.userId, userId)))[0].category).toBe("Rides");
      expect((await db().select().from(categoryRules).where(eq(categoryRules.userId, other.userId)))[0].category).toBe("Ride sharing");
      expect(await categorize(db(), "saif ullah", userId)).toBe("Rides");
    });

    test("refuses a clashing name, a leftover plan under the new name, and another user's category", async () => {
      const a = await create("Ride sharing");
      await create("Rent", "home", "c2");
      expect((await post(`/${a.id}`, { name: "rent" }, "PATCH")).status).toBe(409);
      expect((await post(`/${a.id}`, { name: "Health" }, "PATCH")).status).toBe(409);
      await db().insert(budgets).values({ userId, category: "Rides", limitAmount: 100, periodType: "monthly" });
      expect((await post(`/${a.id}`, { name: "Rides" }, "PATCH")).status).toBe(409);
      const other = await seedUserAndSession(db());
      expect((await call(`/${a.id}`, { method: "PATCH", cookieOverride: other.cookie, body: JSON.stringify({ name: "Mine now" }) })).status).toBe(404);
      expect((await post(`/${a.id}`, {}, "PATCH")).status).toBe(400);
    });

    test("changing only the case of the name is allowed", async () => {
      const c = await create("Ride sharing");
      expect((await post(`/${c.id}`, { name: "Ride Sharing" }, "PATCH")).status).toBe(200);
    });

    test("built-ins cannot be renamed", async () => {
      expect((await post("/1", { name: "Mine" }, "PATCH")).status).toBe(404);
      const [row] = await db().select().from(userCategories).where(eq(userCategories.userId, userId));
      expect(row).toBeUndefined();
    });
  });

  describe("DELETE /:id", () => {
    test("moves payments and rules to the chosen category, and says how many", async () => {
      const c = await create();
      const a = await tx(userId, { category: "Ride sharing" });
      const b = await tx(userId, { category: "Ride sharing" });
      const keep = await tx(userId, { category: "Health" });
      await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Ride sharing" });
      const res = await post(`/${c.id}`, { moveTo: "transport" }, "DELETE");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ moved: 2, rules: 1, moveTo: "Transport", budget: null });
      expect(await catOf(a.id)).toBe("Transport");
      expect(await catOf(b.id)).toBe("Transport");
      expect(await catOf(keep.id)).toBe("Health");
      expect((await db().select().from(categoryRules).where(eq(categoryRules.userId, userId)))[0].category).toBe("Transport");
      expect(await db().select().from(userCategories).where(eq(userCategories.userId, userId))).toHaveLength(0);
    });

    test("merging into another custom category works the same way", async () => {
      const a = await create("Ride sharing");
      const b = await create("Commute", "bus", "c2");
      const t = await tx(userId, { category: "Ride sharing" });
      expect((await post(`/${a.id}`, { moveTo: "commute" }, "DELETE")).status).toBe(200);
      expect(await catOf(t.id)).toBe("Commute");
      expect((await db().select().from(userCategories).where(eq(userCategories.id, b.id))).length).toBe(1);
    });

    test("rules that would go to Uncategorized are dropped, and the plan goes with them", async () => {
      const c = await create();
      await tx(userId, { category: "Ride sharing" });
      await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Ride sharing" });
      await db().insert(budgets).values({ userId, category: "Ride sharing", limitAmount: 5000, periodType: "monthly" });
      const res = await post(`/${c.id}`, { moveTo: "Uncategorized" }, "DELETE");
      expect(await res.json()).toMatchObject({ moved: 1, rules: 1, budget: "removed" });
      expect(await db().select().from(categoryRules).where(eq(categoryRules.userId, userId))).toHaveLength(0);
      expect(await db().select().from(budgets).where(eq(budgets.userId, userId))).toHaveLength(0);
    });

    test("a plan moves across when the target has none, and is added to the target's when it has one", async () => {
      const a = await create("Ride sharing");
      await db().insert(budgets).values({ userId, category: "Ride sharing", limitAmount: 5000, periodType: "monthly", lastAlertedThreshold: "80", lastAlertedPeriodStart: "2026-12-01" });
      const moved = await post(`/${a.id}`, { moveTo: "Transport" }, "DELETE");
      expect(await moved.json()).toMatchObject({ budget: "moved" });
      expect(await db().select().from(budgets).where(eq(budgets.userId, userId))).toMatchObject([{ category: "Transport", limitAmount: 5000, lastAlertedThreshold: null, lastAlertedPeriodStart: null }]);

      const b = await create("Cabs", "car", "c2");
      await db().insert(budgets).values({ userId, category: "Cabs", limitAmount: 2500, periodType: "monthly" });
      const merged = await post(`/${b.id}`, { moveTo: "Transport" }, "DELETE");
      expect(await merged.json()).toMatchObject({ budget: "merged" });
      expect(await db().select().from(budgets).where(eq(budgets.userId, userId))).toMatchObject([{ category: "Transport", limitAmount: 7500 }]);
    });

    test("refuses a missing, unknown, own or legacy target, and someone else's category", async () => {
      const c = await create();
      await tx(userId, { category: "Legacy thing" });
      expect((await call(`/${c.id}`, { method: "DELETE" })).status).toBe(400);
      expect((await post(`/${c.id}`, {}, "DELETE")).status).toBe(400);
      expect((await post(`/${c.id}`, { moveTo: "Nowhere" }, "DELETE")).status).toBe(400);
      expect((await post(`/${c.id}`, { moveTo: "Ride sharing" }, "DELETE")).status).toBe(400);
      expect((await post(`/${c.id}`, { moveTo: "Legacy thing" }, "DELETE")).status).toBe(400);
      const other = await seedUserAndSession(db());
      expect((await call(`/${c.id}`, { method: "DELETE", cookieOverride: other.cookie, body: JSON.stringify({ moveTo: "Health" }) })).status).toBe(404);
      expect(await db().select().from(userCategories).where(eq(userCategories.userId, userId))).toHaveLength(1);
    });

    test("built-ins cannot be deleted", async () => {
      expect((await post("/2", { moveTo: "Health" }, "DELETE")).status).toBe(404);
    });
  });

  describe("rules", () => {
    test("GET /rules lists this user's rules with a readable name and how many payments they cover", async () => {
      const other = await seedUserAndSession(db());
      await tx(userId); await tx(userId); await tx(userId, { deletedAt: "2026-12-02" }); await tx(userId, { reviewStatus: "pending_review" });
      await tx(other.userId);
      await db().insert(categoryRules).values([{ userId, vendorNormalized: "saif ullah", category: "Transport" }, { userId: other.userId, vendorNormalized: "saif ullah", category: "Health" }]);
      const rules = (await (await call("/rules")).json()) as { name: string; vendor: string; category: string; payments: number }[];
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({ vendor: "saif ullah", name: "Saif Ullah", category: "Transport", payments: 2 });
    });

    test("PATCH /rules/:id changes the category, optionally moving past payments, and returns an undo", async () => {
      const t1 = await tx(userId, { category: "Transport" }); const t2 = await tx(userId, { category: "Health" });
      await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Transport" });
      const [rule] = await db().select().from(categoryRules).where(eq(categoryRules.userId, userId));
      const res = await post(`/rules/${rule.id}`, { category: "Groceries", applyToPast: true }, "PATCH");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { moved: number; ids: number[]; undo: unknown };
      expect(body.moved).toBe(2);
      expect(body.ids.sort()).toEqual([t1.id, t2.id].sort());
      expect(await catOf(t1.id)).toBe("Groceries");
      const undo = await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(body.undo) }, env);
      expect(undo.status).toBe(200);
      expect(await catOf(t1.id)).toBe("Transport");
      expect(await catOf(t2.id)).toBe("Health");
      expect((await db().select().from(categoryRules).where(eq(categoryRules.id, rule.id)))[0].category).toBe("Transport");
    });

    test("PATCH /rules/:id refuses another user's rule and a category that is not theirs", async () => {
      const other = await seedUserAndSession(db());
      await db().insert(categoryRules).values({ userId: other.userId, vendorNormalized: "x", category: "Health" });
      const [theirs] = await db().select().from(categoryRules).where(eq(categoryRules.userId, other.userId));
      expect((await post(`/rules/${theirs.id}`, { category: "Health" }, "PATCH")).status).toBe(404);
      await db().insert(categoryRules).values({ userId, vendorNormalized: "y", category: "Health" });
      const [mine] = await db().select().from(categoryRules).where(eq(categoryRules.userId, userId));
      expect((await post(`/rules/${mine.id}`, { category: "Nope" }, "PATCH")).status).toBe(400);
      expect((await post("/rules/abc", { category: "Health" }, "PATCH")).status).toBe(404);
    });

    test("POST /rules makes (or replaces) a rule, which is how removing one is undone", async () => {
      const res = await post("/rules", { vendor: "  Saif Ullah ", category: "Transport" });
      expect(res.status).toBe(201);
      expect(await db().select().from(categoryRules).where(eq(categoryRules.userId, userId))).toMatchObject([{ vendorNormalized: "saif ullah", category: "Transport" }]);
      expect((await post("/rules", { vendor: "saif ullah", category: "Health" })).status).toBe(201);
      expect(await db().select().from(categoryRules).where(eq(categoryRules.userId, userId))).toMatchObject([{ category: "Health" }]);
      expect((await post("/rules", { vendor: "", category: "Health" })).status).toBe(400);
      expect((await post("/rules", { vendor: "x", category: "Nope" })).status).toBe(400);
    });

    test("removing a rule uses the existing DELETE /account/rules/:id", async () => {
      await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Health" });
      const [rule] = await db().select().from(categoryRules).where(eq(categoryRules.userId, userId));
      const res = await accountRoutes.request(`/rules/${rule.id}`, { method: "DELETE", headers: { Cookie: cookie } }, env);
      expect(res.status).toBe(204);
    });
  });
});

describe("PATCH /transactions/:id/category with remember, applyToPast and undo", () => {
  let userId: number;
  let cookie: string;
  const patch = (id: number, body: unknown, who = cookie) =>
    transactionsRoutes.request(`/${id}/category`, { method: "PATCH", headers: { Cookie: who, ...JSON_HEADERS }, body: JSON.stringify(body) }, env);
  const rules = () => db().select().from(categoryRules).where(eq(categoryRules.userId, userId));
  const makeCustom = (name = "Ride sharing") => db().insert(userCategories).values({ userId, name, icon: "car", color: "c1", createdAt: "x" });

  beforeEach(async () => {
    ({ userId, cookie } = await seedUserAndSession(db()));
  });

  test("with only a category it still saves the rule, so older clients are unchanged", async () => {
    const row = await tx(userId);
    const res = await patch(row.id, { category: "Health" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: row.id, category: "Health", moved: 0, ids: [row.id] });
    expect(await rules()).toMatchObject([{ vendorNormalized: "saif ullah", category: "Health" }]);
  });

  test("remember: false changes only this payment and leaves rules alone, even an existing one", async () => {
    await makeCustom();
    const row = await tx(userId);
    const none = await patch(row.id, { category: "Ride sharing", remember: false });
    expect(none.status).toBe(200);
    expect(await catOf(row.id)).toBe("Ride sharing");
    expect(await rules()).toHaveLength(0);
    await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Health" });
    await patch(row.id, { category: "Transport", remember: false });
    expect(await rules()).toMatchObject([{ category: "Health" }]);
  });

  test("applyToPast moves the payee's other committed, live payments, and says how many", async () => {
    await makeCustom();
    const other = await seedUserAndSession(db());
    const row = await tx(userId);
    const old1 = await tx(userId, { date: "2026-11-01" });
    const old2 = await tx(userId, { date: "2026-10-01", category: "Health" });
    const already = await tx(userId, { category: "Ride sharing" });
    const pending = await tx(userId, { reviewStatus: "pending_review" });
    const deleted = await tx(userId, { deletedAt: "2026-12-02" });
    const someoneElse = await tx(userId, { vendorRaw: "Ali Raza", vendorNormalized: "ali raza" });
    const foreign = await tx(other.userId);
    const res = await patch(row.id, { category: "Ride sharing", applyToPast: true });
    const body = (await res.json()) as { moved: number; ids: number[] };
    expect(body.moved).toBe(2);
    expect(body.ids.sort()).toEqual([row.id, old1.id, old2.id].sort());
    for (const id of [row.id, old1.id, old2.id, already.id]) expect(await catOf(id)).toBe("Ride sharing");
    for (const [id, was] of [[pending.id, "Uncategorized"], [deleted.id, "Uncategorized"], [someoneElse.id, "Uncategorized"], [foreign.id, "Uncategorized"]] as const) expect(await catOf(id)).toBe(was);
  });

  test("applyToPast and undo work for a long history (more rows than one D1 statement can bind)", async () => {
    await makeCustom();
    const row = await tx(userId);
    const one = { userId, amount: -1, date: "2026-01-01", vendorRaw: "Saif Ullah", vendorNormalized: "saif ullah", category: "Uncategorized", source: "gmail_email" as const, provenance: "{}", reviewStatus: "committed" as const };
    for (let i = 0; i < 17; i++) await db().insert(transactions).values(Array.from({ length: 6 }, () => one));
    const res = await patch(row.id, { category: "Ride sharing", applyToPast: true });
    const body = (await res.json()) as { moved: number; undo: unknown };
    expect(body.moved).toBe(102);
    expect((await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(body.undo) }, env)).status).toBe(200);
    expect((await db().select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.category, "Uncategorized")))).length).toBe(103);
  });

  test("the earlier-count endpoint says how many would move, without moving any", async () => {
    await makeCustom();
    const row = await tx(userId);
    await tx(userId); await tx(userId, { category: "Health" }); await tx(userId, { category: "Ride sharing" }); await tx(userId, { deletedAt: "2026-12-01" });
    const res = await transactionsRoutes.request(`/${row.id}/earlier-count?category=Ride%20sharing`, { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 2 });
    expect(await catOf(row.id)).toBe("Uncategorized");
    expect((await transactionsRoutes.request(`/${row.id}/earlier-count`, { headers: { Cookie: cookie } }, env)).status).toBe(400);
    expect((await transactionsRoutes.request("/9999/earlier-count?category=Health", { headers: { Cookie: cookie } }, env)).status).toBe(404);
    const other = await seedUserAndSession(db());
    expect((await transactionsRoutes.request(`/${row.id}/earlier-count?category=Health`, { headers: { Cookie: other.cookie } }, env)).status).toBe(404);
  });

  test("only a built-in, one of the user's own, or a value already on their payments is accepted", async () => {
    const row = await tx(userId);
    for (const category of ["Coffee", "ride sharing", "Other user's"]) expect((await patch(row.id, { category })).status, category).toBe(400);
    expect((await patch(row.id, { category: "health" })).status).toBe(200);
    expect(await catOf(row.id)).toBe("Health");
    await makeCustom();
    expect((await patch(row.id, { category: "RIDE SHARING" })).status).toBe(200);
    expect(await catOf(row.id)).toBe("Ride sharing");
    await tx(userId, { vendorRaw: "Old", vendorNormalized: "old", category: "Legacy text" });
    expect((await patch(row.id, { category: "Legacy text" })).status).toBe(200);
    // Another user's custom name does not leak across.
    const other = await seedUserAndSession(db());
    await db().insert(userCategories).values({ userId: other.userId, name: "Theirs", icon: "car", color: "c1", createdAt: "x" });
    expect((await patch(row.id, { category: "Theirs" })).status).toBe(400);
    expect((await patch(row.id, { category: "Health", remember: "yes" })).status).toBe(400);
  });

  test("undo puts back every row, and the rule's previous state (none)", async () => {
    await makeCustom();
    const row = await tx(userId);
    const old = await tx(userId, { category: "Health" });
    const body = (await (await patch(row.id, { category: "Ride sharing", applyToPast: true })).json()) as { undo: unknown };
    expect(await rules()).toHaveLength(1);
    const res = await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(body.undo) }, env);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ids: number[] }).ids.sort()).toEqual([row.id, old.id].sort());
    expect(await catOf(row.id)).toBe("Uncategorized");
    expect(await catOf(old.id)).toBe("Health");
    expect(await rules()).toHaveLength(0);
  });

  test("undo restores a rule that existed before", async () => {
    await db().insert(categoryRules).values({ userId, vendorNormalized: "saif ullah", category: "Transport" });
    const row = await tx(userId, { category: "Transport" });
    const body = (await (await patch(row.id, { category: "Health" })).json()) as { undo: unknown };
    expect(await rules()).toMatchObject([{ category: "Health" }]);
    await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(body.undo) }, env);
    expect(await rules()).toMatchObject([{ category: "Transport" }]);
    expect(await catOf(row.id)).toBe("Transport");
  });

  test("undo never overwrites a later change", async () => {
    const row = await tx(userId);
    const old = await tx(userId, { category: "Health" });
    const body = (await (await patch(row.id, { category: "Transport", applyToPast: true })).json()) as { undo: unknown };
    await patch(old.id, { category: "Utilities", remember: false });
    await patch(row.id, { category: "Groceries" }); // also moves the rule on
    const res = await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(body.undo) }, env);
    expect(res.status).toBe(200);
    expect(await catOf(old.id)).toBe("Utilities");
    expect(await catOf(row.id)).toBe("Groceries");
    expect(await rules()).toMatchObject([{ category: "Groceries" }]);
  });

  test("undo only touches the caller's own rows and refuses a malformed undo", async () => {
    const row = await tx(userId);
    const other = await seedUserAndSession(db());
    const theirs = await tx(other.userId, { category: "Transport" });
    const res = await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify({ category: "Transport", changes: [{ id: theirs.id, category: "Health" }], rule: null }) }, env);
    expect(res.status).toBe(200);
    expect(await catOf(theirs.id)).toBe("Transport");
    for (const bad of [{}, { category: "x", changes: "no" }, { category: "x", changes: [{ id: "1", category: "y" }] }, { category: "x", changes: [], rule: { vendor: "", previous: null } }]) {
      expect((await transactionsRoutes.request("/undo-category", { method: "POST", headers: { Cookie: cookie, ...JSON_HEADERS }, body: JSON.stringify(bad) }, env)).status).toBe(400);
    }
    expect(await catOf(row.id)).toBe("Uncategorized");
  });
});
