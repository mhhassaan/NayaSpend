import { legacyError, requestErrorHandler, requireObject } from "../errors";
import { suggestionContext } from "../services/suggestionContext";
import type { SuggestionEnv } from "../services/llmSuggestionService";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { logMissedTransaction, ValidationError } from "../adapters/manualAdapter";

type Env = SuggestionEnv & {
  DB: D1Database;
};

// [Phase 8 Task 5] Chained so `typeof missedTransactionsRoutes` carries
// its route's schema -- see the identical fix/explanation in index.ts.
export const missedTransactionsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .post("/", async (c) => {
  let body: { vendorRaw?: unknown; amountCents?: unknown; date?: unknown; direction?: unknown; category?: unknown };
  try {
    body = requireObject(await c.req.json());
  } catch {
    return legacyError(c, "Request body must be valid JSON", 400);
  }

  const db = drizzle(c.env.DB);
  try {
    const result = await logMissedTransaction(db, {
      vendorRaw: String(body.vendorRaw ?? ""),
      amountCents: Number(body.amountCents),
      date: String(body.date ?? ""),
      ...(body.direction === undefined ? {} : { direction: body.direction as "in" | "out" }),
      ...(body.category === undefined || body.category === null ? {} : { category: String(body.category) }),
    }, c.get("user").id, suggestionContext(c));
    return c.json(result, 201);
  } catch (err) {
    // Only a validation failure is the caller's fault (400) -- anything
    // else (a D1 error, a bug in categorize) is a real server error and
    // must not be reported, or mistaken for, a bad request.
    if (err instanceof ValidationError) {
      return legacyError(c, err.message, 400);
    }
    throw err;
  }
});
