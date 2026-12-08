import { AppError, logError, normalizeError, legacyError, requestErrorHandler, requireObject } from "../errors";
import { generateSuggestion, type SuggestionEnv } from "../services/llmSuggestionService";
import { Hono } from "hono";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { transactions } from "../db/schema";
import { categorize, normalize } from "../services/categorizationEngine";
import { earlierCount, recategorize, resolveCategory, undoRecategorize } from "../services/categories";
import { runDedupCheck } from "../services/dedupEngine";

const RESOLVE_REVIEW_ACTIONS = ["commit", "reject"] as const;
type ResolveReviewAction = (typeof RESOLVE_REVIEW_ACTIONS)[number];

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Same round-trip-through-Date validation manualAdapter.ts/bills.ts use --
// the regex alone accepts calendar-impossible values like "2026-02-31".
function isValidIsoDate(date: unknown): date is string {
  if (typeof date !== "string" || !ISO_DATE_PATTERN.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

const DEDUP_ACTIONS = ["kept", "discarded", "confirmed_distinct"] as const;
type DedupAction = (typeof DEDUP_ACTIONS)[number];

type Env = SuggestionEnv & {
  DB: D1Database;
};

// [Phase 8 Task 5] Chained (not separate statements) so `typeof
// transactionsRoutes` carries every route's merged schema -- required for
// Hono's RPC client (`hc<AppType>()`) to infer anything beyond `unknown`
// for this sub-app. See the identical fix in index.ts for the full
// explanation; the same issue exists in every route file independently,
// since each is its own Hono instance mounted into the main app.
export const transactionsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .post("/fix-sign-convention", async (c) => {
    const db = drizzle(c.env.DB);
    const result = await db
      .update(transactions)
      .set({ amount: sql`-${transactions.amount}` })
      .where(and(
        eq(transactions.userId, c.get("user").id),
        inArray(transactions.source, ["manual_missed", "gmail_email"]),
        eq(transactions.reviewStatus, "committed"),
        isNull(transactions.deletedAt),
        gt(transactions.amount, 0)
      ))
      .run();

    return c.json({ fixed: result.meta.changes });
  })
  .post("/recategorize", async (c) => {
    const db = drizzle(c.env.DB);
    const eligible = and(
      eq(transactions.userId, c.get("user").id),
      eq(transactions.category, "Uncategorized"),
      eq(transactions.reviewStatus, "committed"),
      isNull(transactions.deletedAt)
    );
    const rows = await db.select().from(transactions).where(eligible);
    let recategorized = 0;

    for (const row of rows) {
      const category = await categorize(db, row.vendorNormalized, c.get("user").id);
      if (category === "Uncategorized") continue;

      // Recheck eligibility so a concurrent manual correction is never overwritten.
      const changed = await db
        .update(transactions)
        .set({ category, suggestion: null, suggestionStatus: row.suggestionStatus === "pending" ? "dismissed" : row.suggestionStatus })
        .where(and(eq(transactions.id, row.id), eligible))
        .returning({ id: transactions.id });
      recategorized += changed.length;
    }

    return c.json({ recategorized });
  })
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const reviewStatus = c.req.query("reviewStatus");

    const rows = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, c.get("user").id),
          isNull(transactions.deletedAt),
          reviewStatus ? eq(transactions.reviewStatus, reviewStatus) : undefined
        )
      )
      .orderBy(desc(transactions.date), desc(transactions.occurredAt), desc(transactions.id));

    return c.json(rows.map(row => c.env.DEEPSEEK_API_KEY?.trim() ? row : { ...row, suggestion: null }));
  })
  .post("/:id/suggestion", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const id = Number(c.req.param("id"));
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.id, id), isNull(transactions.deletedAt)));
    if (!row) return legacyError(c, "not found", 404);
    try {
      const suggestion = await generateSuggestion(db, c.env, userId, id, true);
      return c.json({ suggestion });
    } catch (err) {
      logError("transactions.suggestion", err, { userId });
      const error = err instanceof AppError ? err : normalizeError(err);
      return c.json({ suggestion: null, error: { code: error.code, message: error.userMessage, hint: error.hint } });
    }
  })
  .delete("/:id/suggestion", async (c) => {
    const db = drizzle(c.env.DB);
    const changed = await db.update(transactions).set({ suggestion: null, suggestionStatus: "dismissed" }).where(and(
      eq(transactions.userId, c.get("user").id), eq(transactions.id, Number(c.req.param("id"))), isNull(transactions.deletedAt)
    )).returning({ id: transactions.id });
    if (!changed.length) return legacyError(c, "not found", 404);
    return c.json({ suggestion: null });
  })
  .get("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));

    if (!row) {
      return legacyError(c, "not found", 404);
    }
    return c.json(c.env.DEEPSEEK_API_KEY?.trim() ? row : { ...row, suggestion: null });
  })
  .patch("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));

    if (!row) {
      return legacyError(c, "not found", 404);
    }

    let body: { vendorRaw?: unknown; amount?: unknown; date?: unknown; category?: unknown };
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }

    const updates: Partial<typeof transactions.$inferInsert> = {};
    if (body.vendorRaw !== undefined) {
      const vendorRaw = typeof body.vendorRaw === "string" ? body.vendorRaw.trim() : "";
      if (!vendorRaw) {
        return legacyError(c, "vendorRaw must be a non-empty string", 400);
      }
      updates.vendorRaw = vendorRaw;
      updates.vendorNormalized = normalize(vendorRaw);
    }
    if (body.amount !== undefined) {
      if (typeof body.amount !== "number" || !Number.isSafeInteger(body.amount) || body.amount === 0) {
        return legacyError(c, "amount must be a non-zero whole number of paisa", 400);
      }
      updates.amount = body.amount;
    }
    if (body.date !== undefined) {
      if (!isValidIsoDate(body.date)) {
        return legacyError(c, "date must be a valid ISO YYYY-MM-DD calendar date", 400);
      }
      updates.date = body.date;
    }
    if (body.category !== undefined) {
      const category = typeof body.category === "string" ? body.category.trim() : "";
      if (!category) {
        return legacyError(c, "category must be a non-empty string", 400);
      }
      updates.category = category;
    }

    if (Object.keys(updates).length) {
      updates.suggestion = null;
      updates.suggestionStatus = "dismissed";
    }
    await db.update(transactions).set(updates).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));
    const [updated] = await db.select().from(transactions).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));
    return c.json(updated);
  })
  .get("/:id/earlier-count", async (c) => {
    // Read-only: how many other payments to this payee would move if the user picked `category` and chose "Always".
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.id, id)));
    if (!row) return legacyError(c, "not found", 404);
    const category = c.req.query("category")?.trim();
    if (!category) return legacyError(c, "category must be a non-empty string", 400);
    return c.json({ count: await earlierCount(db, userId, row.vendorNormalized, category, row.id) });
  })
  .patch("/:id/category", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.id, id)));

    if (!row) {
      return legacyError(c, "not found", 404);
    }

    let body: { category?: unknown; remember?: unknown; applyToPast?: unknown };
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    const asked = typeof body.category === "string" ? body.category.trim() : "";
    if (!asked) {
      return legacyError(c, "category must be a non-empty string", 400);
    }
    if ((body.remember !== undefined && typeof body.remember !== "boolean") || (body.applyToPast !== undefined && typeof body.applyToPast !== "boolean")) {
      return legacyError(c, "remember and applyToPast must be true or false", 400);
    }
    const category = await resolveCategory(db, userId, asked);
    if (!category) {
      return legacyError(c, "That category isn't one of yours. Pick a built-in one or make your own first.", 400, "validation_failed", "Pick a category from the list.");
    }

    // remember omitted = save the rule, as before this option existed, so older clients keep working.
    const result = await recategorize(db, userId, { vendorNormalized: row.vendorNormalized, category, rowId: id, remember: body.remember !== false, applyToPast: body.applyToPast === true });
    return c.json({ id, category, moved: result.moved, ids: result.ids, undo: result.undo });
  })
  .post("/undo-category", async (c) => {
    // Puts back what one PATCH /:id/category (or a rule change) did, from the `undo` it returned.
    let body: Record<string, unknown>;
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    const text = (v: unknown) => (typeof v === "string" && v.trim() && v.length <= 60 ? v : null);
    const rawChanges = Array.isArray(body.changes) ? body.changes : null;
    const category = text(body.category);
    const changes = rawChanges?.map((x) => (x && typeof x === "object" && Number.isSafeInteger((x as { id?: unknown }).id) && text((x as { category?: unknown }).category) ? { id: (x as { id: number }).id, category: (x as { category: string }).category } : null));
    if (!category || !changes || changes.length > 5000 || changes.some((x) => !x)) return legacyError(c, "Send the undo you were given: category, changes and rule.", 400);
    const rule = body.rule === null || body.rule === undefined ? null : (() => {
      const r = body.rule as { vendor?: unknown; previous?: unknown };
      const vendor = text(r.vendor);
      return vendor && (r.previous === null || text(r.previous)) ? { vendor, previous: r.previous as string | null } : undefined;
    })();
    if (rule === undefined) return legacyError(c, "The rule in the undo is not valid.", 400);
    const ids = await undoRecategorize(drizzle(c.env.DB), c.get("user").id, { category, changes: changes as { id: number; category: string }[], rule });
    return c.json({ restored: ids.length, ids });
  })
  .post("/:id/resolve-review", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const [row] = await db.select().from(transactions).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));

    if (!row) {
      return legacyError(c, "not found", 404);
    }

    let body: { action?: unknown };
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    const action = body.action;
    if (!RESOLVE_REVIEW_ACTIONS.includes(action as ResolveReviewAction)) {
      return legacyError(c, `action must be one of: ${RESOLVE_REVIEW_ACTIONS.join(", ")}`, 400);
    }
    if (row.reviewStatus !== "pending_review") {
      return legacyError(c, "this transaction is not pending review", 400);
    }

    if (action === "reject") {
      await db.update(transactions).set({ deletedAt: new Date().toISOString(), suggestion: null, suggestionStatus: "dismissed" }).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));
      return c.json({ resolved: "reject", matched: false });
    }

    // A quarantined row starts as a zero-amount placeholder (see
    // gmailAdapter.ts/statementAdapter.ts's buildQuarantinedRow) -- the
    // frontend is required to PATCH real values in before committing.
    // Reject a commit that skipped that edit rather than writing junk
    // into the ledger.
    if (!Number.isSafeInteger(row.amount) || row.amount === 0) {
      return legacyError(c, "amount must be a non-zero whole number of paisa before this row can be committed", 400);
    }

    await db.update(transactions).set({ reviewStatus: "committed", suggestion: null, suggestionStatus: "dismissed" }).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));
    // Committing a quarantined row makes it eligible for dedup comparison for
    // the first time -- the spec requires re-running the check immediately
    // against the now-larger committed set, not waiting for some other event.
    const { matched } = await runDedupCheck(db, id);
    return c.json({ resolved: "commit", matched });
  })
  .post("/:id/resolve-dedup", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);

    let body: { action?: unknown };
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    const action = body.action;
    if (!DEDUP_ACTIONS.includes(action as DedupAction)) {
      return legacyError(c, `action must be one of: ${DEDUP_ACTIONS.join(", ")}`, 400);
    }

    const [target] = await db.select().from(transactions).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, id)));
    if (!target) {
      return legacyError(c, "not found", 404);
    }
    if (!target.dedupGroupId) {
      return legacyError(c, "transaction has no dedup_group_id to resolve", 400);
    }
    if (target.dedupResolution !== "pending") {
      // Already resolved one way or another -- re-resolving (a double
      // submission, a changed mind, or the frontend targeting the other
      // side of the same pair) must never be allowed to silently
      // overwrite a settled outcome. Without this guard, resolving the
      // *other* side of an already-resolved pair can soft-delete both
      // rows (e.g. kept->kept on each side in turn discards both).
      return legacyError(c, "this dedup pair has already been resolved", 409);
    }

    const [counterpart] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.userId, c.get("user").id), eq(transactions.dedupGroupId, target.dedupGroupId), ne(transactions.id, target.id)));
    if (!counterpart) {
      // runDedupCheck always writes a dedup_group_id to exactly two rows --
      // a missing counterpart means the data is already inconsistent, not
      // something this request can fix.
      return legacyError(c, "no paired counterpart found for this dedup_group_id", 400);
    }

    const now = new Date().toISOString();
    const resolution = action as DedupAction;

    // kept/discarded are complementary: one side is kept, the other
    // soft-deleted as the duplicate. confirmed_distinct writes the same
    // value to both sides and deletes neither -- "not actually duplicates,
    // keep both, stop asking."
    const [targetUpdate, counterpartUpdate] =
      resolution === "kept"
        ? [{ dedupResolution: "kept" as const }, { dedupResolution: "discarded" as const, deletedAt: now }]
        : resolution === "discarded"
          ? [{ dedupResolution: "discarded" as const, deletedAt: now }, { dedupResolution: "kept" as const }]
          : [{ dedupResolution: "confirmed_distinct" as const }, { dedupResolution: "confirmed_distinct" as const }];

    await db.batch([
      db.update(transactions).set({ ...targetUpdate, suggestion: null, suggestionStatus: "dismissed" }).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, target.id))),
      db.update(transactions).set({ ...counterpartUpdate, suggestion: null, suggestionStatus: "dismissed" }).where(and(eq(transactions.userId, c.get("user").id), eq(transactions.id, counterpart.id))),
    ]);

    return c.json({ resolved: resolution });
  });
