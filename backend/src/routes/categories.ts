import { Hono } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import { CATEGORY_COLORS, CATEGORY_ICONS, CATEGORY_NAME_MAX, CUSTOM_CATEGORY_LIMIT } from "../../../shared/categories";
import { legacyError, requestErrorHandler, requireObject } from "../errors";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { budgets, categoryRules, transactions, userCategories } from "../db/schema";
import { normalize } from "../services/categorizationEngine";
import { budgetFate, builtinName, customCategories, recategorize, resolveCategory, UNCATEGORIZED, viewOf } from "../services/categories";

type Env = { DB: D1Database };

// The user's categories: the built-ins (fixed look) plus their own, and the "remember" rules that sort payments.
// Category names are free text on transactions, budgets and rules, so renaming or deleting one rewrites those for
// this user in one batch.

async function json(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try {
    return requireObject(await c.req.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const ICONS = CATEGORY_ICONS as readonly string[];
const COLORS = CATEGORY_COLORS as readonly string[];

export const categoriesRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [rows, rules] = await Promise.all([
      customCategories(db, userId),
      db.select({ category: categoryRules.category, n: sql<number>`count(*)` }).from(categoryRules).where(eq(categoryRules.userId, userId)).groupBy(categoryRules.category),
    ]);
    return c.json(viewOf(rows, new Map(rules.map((r) => [r.category, Number(r.n)]))));
  })

  /* ---------- rules: "this payee always goes to that category" ---------- */
  .get("/rules", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [rules, counts] = await Promise.all([
      db.select().from(categoryRules).where(eq(categoryRules.userId, userId)),
      db.select({ vendor: sql<string>`lower(trim(${transactions.vendorNormalized}))`, name: sql<string>`max(${transactions.vendorRaw})`, n: sql<number>`count(*)` }).from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.reviewStatus, "committed"), isNull(transactions.deletedAt)))
        .groupBy(sql`lower(trim(${transactions.vendorNormalized}))`),
    ]);
    const byVendor = new Map(counts.map((r) => [r.vendor, r]));
    return c.json(rules
      .map((r) => ({ id: r.id, vendor: r.vendorNormalized, name: byVendor.get(r.vendorNormalized)?.name ?? r.vendorNormalized, category: r.category, payments: Number(byVendor.get(r.vendorNormalized)?.n ?? 0) }))
      .sort((a, b) => a.name.localeCompare(b.name)));
  })
  .post("/rules", async (c) => {
    const body = await json(c);
    if (!body) return legacyError(c, "Request body must be valid JSON", 400);
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const vendor = typeof body.vendor === "string" ? normalize(body.vendor) : "";
    if (!vendor) return legacyError(c, "vendor must be a non-empty string", 400);
    const category = await resolveCategory(db, userId, body.category);
    if (!category) return legacyError(c, "That category isn't one of yours.", 400, "validation_failed", "Pick a built-in category or one you made.");
    if (body.applyToPast !== undefined && typeof body.applyToPast !== "boolean") return legacyError(c, "applyToPast must be true or false", 400);
    const result = await recategorize(db, userId, { vendorNormalized: vendor, category, remember: true, applyToPast: body.applyToPast === true });
    const [rule] = await db.select().from(categoryRules).where(and(eq(categoryRules.userId, userId), eq(categoryRules.vendorNormalized, vendor)));
    return c.json({ id: rule.id, vendor, category, moved: result.moved, ids: result.ids, undo: result.undo }, 201);
  })
  .patch("/rules/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [rule] = Number.isInteger(id) ? await db.select().from(categoryRules).where(and(eq(categoryRules.id, id), eq(categoryRules.userId, userId))) : [];
    if (!rule) return legacyError(c, "not found", 404);
    const body = await json(c);
    if (!body) return legacyError(c, "Request body must be valid JSON", 400);
    const category = await resolveCategory(db, userId, body.category);
    if (!category) return legacyError(c, "That category isn't one of yours.", 400, "validation_failed", "Pick a built-in category or one you made.");
    if (body.applyToPast !== undefined && typeof body.applyToPast !== "boolean") return legacyError(c, "applyToPast must be true or false", 400);
    const result = await recategorize(db, userId, { vendorNormalized: rule.vendorNormalized, category, remember: true, applyToPast: body.applyToPast === true });
    return c.json({ id, vendor: rule.vendorNormalized, category, moved: result.moved, ids: result.ids, undo: result.undo });
  })

  /* ---------- the categories themselves ---------- */
  .post("/", async (c) => {
    const body = await json(c);
    if (!body) return legacyError(c, "Request body must be valid JSON", 400);
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return legacyError(c, "Give it a name.", 400);
    if (name.length > CATEGORY_NAME_MAX) return legacyError(c, `Keep it under ${CATEGORY_NAME_MAX} characters.`, 400);
    if (typeof body.icon !== "string" || !ICONS.includes(body.icon)) return legacyError(c, "Pick one of the icons on offer.", 400);
    if (typeof body.color !== "string" || !COLORS.includes(body.color)) return legacyError(c, "Pick one of the colours on offer.", 400);
    const mine = await customCategories(db, userId);
    if (builtinName(name) || mine.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
      return legacyError(c, "You already have one called that.", 409, "conflict", "Pick a different name.");
    }
    if (mine.length >= CUSTOM_CATEGORY_LIMIT) return legacyError(c, `That's ${CUSTOM_CATEGORY_LIMIT} categories of your own, the most we keep. Merge or delete one first.`, 409, "conflict", "Delete or merge a category you don't use.");
    const [row] = await db.insert(userCategories).values({ userId, name, icon: body.icon, color: body.color, createdAt: new Date().toISOString() }).returning();
    return c.json({ id: row.id, name: row.name, icon: row.icon, color: row.color, builtin: false, rules: 0 }, 201);
  })
  .patch("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const mine = await customCategories(db, userId);
    const row = mine.find((m) => m.id === id);
    if (!row) return legacyError(c, "not found", 404);
    const body = await json(c);
    if (!body) return legacyError(c, "Request body must be valid JSON", 400);

    const next = { name: row.name, icon: row.icon, color: row.color };
    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return legacyError(c, "Give it a name.", 400);
      if (name.length > CATEGORY_NAME_MAX) return legacyError(c, `Keep it under ${CATEGORY_NAME_MAX} characters.`, 400);
      if (builtinName(name) || mine.some((m) => m.id !== id && m.name.toLowerCase() === name.toLowerCase())) {
        return legacyError(c, "You already have one called that.", 409, "conflict", "Pick a different name.");
      }
      next.name = name;
    }
    if (body.icon !== undefined) {
      if (typeof body.icon !== "string" || !ICONS.includes(body.icon)) return legacyError(c, "Pick one of the icons on offer.", 400);
      next.icon = body.icon;
    }
    if (body.color !== undefined) {
      if (typeof body.color !== "string" || !COLORS.includes(body.color)) return legacyError(c, "Pick one of the colours on offer.", 400);
      next.color = body.color;
    }
    if (body.name === undefined && body.icon === undefined && body.color === undefined) return legacyError(c, "Send a name, icon or colour to change.", 400);

    const renamed = next.name !== row.name;
    if (renamed && next.name.toLowerCase() !== row.name.toLowerCase()) {
      // A leftover plan already under the new name would end up as two plans for one category.
      const [clash] = await db.select({ id: budgets.id }).from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.category, next.name)));
      if (clash) return legacyError(c, `There's already a plan for ${next.name}. Edit or remove it in Budgets first.`, 409, "conflict", "Remove that plan in Budgets, then rename.");
    }
    const statements: BatchItem<"sqlite">[] = [db.update(userCategories).set(next).where(and(eq(userCategories.id, id), eq(userCategories.userId, userId)))];
    if (renamed) {
      statements.push(
        db.update(transactions).set({ category: next.name }).where(and(eq(transactions.userId, userId), eq(transactions.category, row.name))),
        db.update(budgets).set({ category: next.name }).where(and(eq(budgets.userId, userId), eq(budgets.category, row.name))),
        db.update(categoryRules).set({ category: next.name }).where(and(eq(categoryRules.userId, userId), eq(categoryRules.category, row.name))),
      );
    }
    await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return c.json({ id, ...next, builtin: false });
  })
  .delete("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const mine = await customCategories(db, userId);
    const row = mine.find((m) => m.id === id);
    if (!row) return legacyError(c, "not found", 404);
    const body = await json(c);
    if (!body) return legacyError(c, "Say where its payments go: send {\"moveTo\": \"Uncategorized\"}.", 400);
    const moveTo = await resolveCategory(db, userId, body.moveTo);
    const target = moveTo && (builtinName(moveTo) ?? mine.find((m) => m.name === moveTo)?.name) ? moveTo : null;
    if (!target) return legacyError(c, "Pick a built-in category or one of yours to move its payments to.", 400);
    if (target.toLowerCase() === row.name.toLowerCase()) return legacyError(c, "Pick somewhere other than the category you're deleting.", 400);

    const [count] = await db.select({ n: sql<number>`count(*)` }).from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.category, row.name)));
    const rulesHere = await db.select({ id: categoryRules.id }).from(categoryRules).where(and(eq(categoryRules.userId, userId), eq(categoryRules.category, row.name)));
    const { fate, statements: budgetStatements } = await budgetFate(db, userId, row.name, target);
    const statements: BatchItem<"sqlite">[] = [
      db.update(transactions).set({ category: target }).where(and(eq(transactions.userId, userId), eq(transactions.category, row.name))),
      // A rule that would send a payee to Uncategorized only gets in the way, so those go away.
      target === UNCATEGORIZED
        ? db.delete(categoryRules).where(and(eq(categoryRules.userId, userId), eq(categoryRules.category, row.name)))
        : db.update(categoryRules).set({ category: target }).where(and(eq(categoryRules.userId, userId), eq(categoryRules.category, row.name))),
      ...budgetStatements,
      db.delete(userCategories).where(and(eq(userCategories.id, id), eq(userCategories.userId, userId))),
    ];
    await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return c.json({ moved: Number(count?.n ?? 0), rules: rulesHere.length, moveTo: target, budget: fate });
  });
