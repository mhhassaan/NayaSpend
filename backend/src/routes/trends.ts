import { legacyError, requestErrorHandler } from "../errors";
import { requireAuth } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { getMonthlyTrends, getTrendsHistory, getDailyTrends, getYearlyTrends } from "../services/trendsService";

type Env = {
  DB: D1Database;
};

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_HISTORY_MONTHS = 6;
const MAX_HISTORY_MONTHS = 24;

// [Phase 8 Task 5] Chained so `typeof trendsRoutes` carries every route's
// schema -- see the identical fix/explanation in index.ts.
export const trendsRoutes = new Hono<{ Bindings: Env }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const monthParam = c.req.query("month");
    const month = monthParam ?? new Date().toISOString().slice(0, 7);

    if (!MONTH_PATTERN.test(month)) {
      return legacyError(c, "month must be in YYYY-MM format", 400);
    }

    const db = drizzle(c.env.DB);
    const result = await getMonthlyTrends(db, month, c.get("user").id);
    return c.json(result);
  })
  .get("/history", async (c) => {
    const end = c.req.query("end");
    if (end && !MONTH_PATTERN.test(end)) return legacyError(c, "end must be a calendar month in YYYY-MM format", 400);
    const monthsParam = c.req.query("months");
    const months = monthsParam === undefined ? DEFAULT_HISTORY_MONTHS : Number(monthsParam);

    if (!Number.isInteger(months) || months < 1 || months > MAX_HISTORY_MONTHS) {
      return legacyError(c, `months must be an integer between 1 and ${MAX_HISTORY_MONTHS}`, 400);
    }

    const db = drizzle(c.env.DB);
    const result = await getTrendsHistory(db, months, c.get("user").id, end);
    return c.json(result);
  })
  .get("/daily", async (c) => {
    const month = c.req.query("month") ?? new Date().toISOString().slice(0, 7);
    if (!MONTH_PATTERN.test(month)) return legacyError(c, "month must be a calendar month in YYYY-MM format", 400);
    return c.json(await getDailyTrends(drizzle(c.env.DB), month, c.get("user").id));
  })
  .get("/years", async (c) => c.json(await getYearlyTrends(drizzle(c.env.DB), c.get("user").id)));
