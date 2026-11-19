import { legacyError, requestErrorHandler, requireObject } from "../errors";
import { Hono } from "hono";
import { and, eq, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { budgets } from "../db/schema";

type Env = {
  DB: D1Database;
};

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// [Phase 8 Task 5] Chained so `typeof budgetsRoutes` carries every route's
// schema -- see the identical fix/explanation in index.ts.
export const budgetsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const rows = await db.select().from(budgets).where(eq(budgets.userId, c.get("user").id));
    return c.json(rows);
  })
  .post("/", async (c) => {
  let body: { category?: unknown; limitAmount?: unknown; periodType?: unknown };
  try {
    body = requireObject(await c.req.json());
  } catch {
    return legacyError(c, "Request body must be valid JSON", 400);
  }

  const category = typeof body.category === "string" ? body.category.trim() : "";
  if (!category) {
    return legacyError(c, "category must be a non-empty string", 400);
  }
  if (!isPositiveInteger(body.limitAmount)) {
    return legacyError(c, "limitAmount must be a whole number of paisa greater than 0", 400);
  }
  if (body.periodType !== "monthly") {
    return legacyError(c, 'periodType must be "monthly"', 400);
  }

  const db = drizzle(c.env.DB);
  const [duplicate] = await db.select({ id: budgets.id }).from(budgets).where(and(eq(budgets.userId, c.get("user").id), eq(budgets.category, category), eq(budgets.periodType, "monthly")));
  if (duplicate) return legacyError(c, "A monthly budget already exists for this category. Edit the existing budget instead.", 409, "duplicate_budget", "Edit the existing monthly budget.");
  const [row] = await db
    .insert(budgets)
    .values({ userId: c.get("user").id, category, limitAmount: body.limitAmount, periodType: body.periodType })
    .returning();

  return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = drizzle(c.env.DB);
  const [row] = await db.select().from(budgets).where(and(eq(budgets.id, id), eq(budgets.userId, c.get("user").id)));
  if (!row) {
    return legacyError(c, "not found", 404);
  }

  let body: { category?: unknown; limitAmount?: unknown; periodType?: unknown };
  try {
    body = requireObject(await c.req.json());
  } catch {
    return legacyError(c, "Request body must be valid JSON", 400);
  }

  const updates: Partial<typeof budgets.$inferInsert> = {};
  if (body.category !== undefined) {
    const category = typeof body.category === "string" ? body.category.trim() : "";
    if (!category) {
      return legacyError(c, "category must be a non-empty string", 400);
    }
    updates.category = category;
  }
  if (body.limitAmount !== undefined) {
    if (!isPositiveInteger(body.limitAmount)) {
      return legacyError(c, "limitAmount must be a whole number of paisa greater than 0", 400);
    }
    updates.limitAmount = body.limitAmount;
  }
  if (body.periodType !== undefined) {
    if (body.periodType !== "monthly") {
      return legacyError(c, 'periodType must be "monthly"', 400);
    }
    updates.periodType = body.periodType;
  }

  if (!Object.keys(updates).length) return legacyError(c, "Supply category, limitAmount or periodType to update the budget.", 400);
  const [duplicate] = await db.select({ id: budgets.id }).from(budgets).where(and(eq(budgets.userId, c.get("user").id), eq(budgets.category, updates.category ?? row.category), eq(budgets.periodType, "monthly"), ne(budgets.id, id)));
  if (duplicate) return legacyError(c, "A monthly budget already exists for this category. Edit the existing budget instead.", 409, "duplicate_budget");
  await db.update(budgets).set(updates).where(and(eq(budgets.id, id), eq(budgets.userId, c.get("user").id)));
  const [updated] = await db.select().from(budgets).where(and(eq(budgets.id, id), eq(budgets.userId, c.get("user").id)));
  return c.json(updated);
  })
  .delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = drizzle(c.env.DB);
  const [row] = await db.select().from(budgets).where(and(eq(budgets.id, id), eq(budgets.userId, c.get("user").id)));
  if (!row) {
    return legacyError(c, "not found", 404);
  }

  await db.delete(budgets).where(and(eq(budgets.id, id), eq(budgets.userId, c.get("user").id)));
    return c.body(null, 204);
  });
