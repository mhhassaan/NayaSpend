import { legacyError, requestErrorHandler, requireObject } from "../errors";
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { bills } from "../db/schema";

type Env = {
  DB: D1Database;
};

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// Same round-trip-through-Date validation manualAdapter.ts uses -- the
// regex alone accepts calendar-impossible values like "2026-02-31".
function isValidIsoDate(date: unknown): date is string {
  if (typeof date !== "string" || !ISO_DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

// [Phase 8 Task 5] Chained so `typeof billsRoutes` carries every route's
// schema -- see the identical fix/explanation in index.ts.
export const billsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const rows = await db.select().from(bills).where(eq(bills.userId, c.get("user").id));
    return c.json(rows);
  })
  .post("/", async (c) => {
  let body: { vendor?: unknown; expectedAmount?: unknown; expectedInterval?: unknown; nextDueDate?: unknown };
  try {
    body = requireObject(await c.req.json());
  } catch {
    return legacyError(c, "Request body must be valid JSON", 400);
  }

  const vendor = typeof body.vendor === "string" ? body.vendor.trim() : "";
  if (!vendor) {
    return legacyError(c, "vendor must be a non-empty string", 400);
  }
  if (!isPositiveInteger(body.expectedAmount)) {
    return legacyError(c, "expectedAmount must be a whole number of paisa greater than 0", 400);
  }
  const expectedInterval = typeof body.expectedInterval === "string" ? body.expectedInterval.trim() : "";
  if (!expectedInterval) {
    return legacyError(c, "expectedInterval must be a non-empty string", 400);
  }
  if (!isValidIsoDate(body.nextDueDate)) {
    return legacyError(c, "nextDueDate must be a valid ISO YYYY-MM-DD calendar date", 400);
  }

  const db = drizzle(c.env.DB);
  const [row] = await db
    .insert(bills)
    .values({ userId: c.get("user").id, vendor, expectedAmount: body.expectedAmount, expectedInterval, nextDueDate: body.nextDueDate })
    .returning();

  return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = drizzle(c.env.DB);
  const [row] = await db.select().from(bills).where(and(eq(bills.id, id), eq(bills.userId, c.get("user").id)));
  if (!row) {
    return legacyError(c, "not found", 404);
  }

  let body: { vendor?: unknown; expectedAmount?: unknown; expectedInterval?: unknown; nextDueDate?: unknown };
  try {
    body = requireObject(await c.req.json());
  } catch {
    return legacyError(c, "Request body must be valid JSON", 400);
  }

  const updates: Partial<typeof bills.$inferInsert> = {};
  if (body.vendor !== undefined) {
    const vendor = typeof body.vendor === "string" ? body.vendor.trim() : "";
    if (!vendor) {
      return legacyError(c, "vendor must be a non-empty string", 400);
    }
    updates.vendor = vendor;
  }
  if (body.expectedAmount !== undefined) {
    if (!isPositiveInteger(body.expectedAmount)) {
      return legacyError(c, "expectedAmount must be a whole number of paisa greater than 0", 400);
    }
    updates.expectedAmount = body.expectedAmount;
  }
  if (body.expectedInterval !== undefined) {
    const expectedInterval = typeof body.expectedInterval === "string" ? body.expectedInterval.trim() : "";
    if (!expectedInterval) {
      return legacyError(c, "expectedInterval must be a non-empty string", 400);
    }
    updates.expectedInterval = expectedInterval;
  }
  if (body.nextDueDate !== undefined) {
    if (!isValidIsoDate(body.nextDueDate)) {
      return legacyError(c, "nextDueDate must be a valid ISO YYYY-MM-DD calendar date", 400);
    }
    updates.nextDueDate = body.nextDueDate;
  }

  if (!Object.keys(updates).length) return legacyError(c, "Supply vendor, expectedAmount, expectedInterval or nextDueDate to update the bill.", 400);
  await db.update(bills).set(updates).where(and(eq(bills.id, id), eq(bills.userId, c.get("user").id)));
  const [updated] = await db.select().from(bills).where(and(eq(bills.id, id), eq(bills.userId, c.get("user").id)));
  return c.json(updated);
  })
  .delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = drizzle(c.env.DB);
  const [row] = await db.select().from(bills).where(and(eq(bills.id, id), eq(bills.userId, c.get("user").id)));
  if (!row) {
    return legacyError(c, "not found", 404);
  }

  await db.delete(bills).where(and(eq(bills.id, id), eq(bills.userId, c.get("user").id)));
    return c.body(null, 204);
  });
