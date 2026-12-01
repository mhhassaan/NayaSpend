import { legacyError, requestErrorHandler } from "../errors";
import { suggestionContext } from "../services/suggestionContext";
import type { SuggestionEnv } from "../services/llmSuggestionService";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { hasStatementHeaders, importStatementCsv, parseStatementCsv, previewStatementCsv, undoStatementImport } from "../adapters/statementAdapter";

type Env = SuggestionEnv & {
  DB: D1Database;
};

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;

const ACCEPTED_CONTENT_TYPES = new Set(["text/csv", "text/plain", "application/vnd.ms-excel"]);

function looksLikeCsv(file: File): boolean {
  if (file.name.toLowerCase().endsWith(".csv")) return true;
  return ACCEPTED_CONTENT_TYPES.has(file.type);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// [Phase 8 Task 5] Chained so `typeof statementsRoutes` carries its
// route's schema -- see the identical fix/explanation in index.ts.
export const statementsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .post("/", async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;

  if (!(file instanceof File)) {
    return legacyError(c, "Choose a statement file to upload.", 400, "statement_file_required", "Select a CSV file exported from NayaPay.");
  }
  if (!looksLikeCsv(file)) {
    return legacyError(c, "This file type is not supported. Upload a CSV statement exported from NayaPay.", 400, "statement_wrong_type");
  }

  if (file.size > MAX_STATEMENT_BYTES) return legacyError(c, "The statement is too large. The limit is 5 MiB; export a shorter date range and upload again.", 400, "statement_too_large");
  const text = await file.text();
  if (!text.trim()) return legacyError(c, "This statement file is empty. Export a CSV from NayaPay and upload it again.", 422, "statement_empty");
  const recognised = hasStatementHeaders(text);

  // [Final review C1] fileRef must be stable across re-uploads of the
  // same content -- a timestamp-based fileRef gave every upload a fresh
  // idempotency key, so a retry (or an accidental double-submit) silently
  // double-imported every row. Hashing the content makes the same file
  // produce the same fileRef every time, which is what
  // importStatementCsv's own (fileRef, rowIndex) idempotency key relies on.
  const fileRef = await sha256Hex(text);

  // [Final review I4] zero data rows (an empty file, or a header-only
  // CSV) has nothing to import -- a 201 with imported: 0 reads as a
  // misleading success per the plan's Review Focus item.
  const rows = parseStatementCsv(text, fileRef);
  if (rows.length === 0) {
    return legacyError(c, "This statement has column headings but no transaction rows. Export a date range containing transactions.", 422, "statement_no_rows");
  }

  const db = drizzle(c.env.DB);
  const parsedCount = rows.filter(row => row.confidence === "high").length;
  const outcomeFor = (inserted: number) => !recognised ? "statement_unrecognised" : inserted === 0 ? "statement_all_duplicates" : parsedCount === 0 ? "statement_zero_parsed" : parsedCount < rows.length ? "statement_partial" : "statement_imported";

  // Dry run (?dryRun=1): the same checks, parse and email matching, nothing written. Per-row outcomes and the same counts the
  // real upload would return. Scoped to the signed-in user.
  if (c.req.query("dryRun") === "1") {
    const preview = await previewStatementCsv(db, text, fileRef, c.get("user").id);
    const adds = preview.rows.filter((r) => r.outcome === "new" || r.outcome === "matched");
    const dates = adds.flatMap((r) => (r.date ? [r.date] : [])).sort();
    return c.json({
      dryRun: true,
      fileRef,
      recognised,
      outcome: outcomeFor(preview.counts.added + preview.counts.needsReview),
      counts: preview.counts,
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
      spentCents: adds.reduce((sum, r) => sum + ((r.amountCents ?? 0) < 0 ? -(r.amountCents ?? 0) : 0), 0),
      gotCents: adds.reduce((sum, r) => sum + ((r.amountCents ?? 0) > 0 ? (r.amountCents ?? 0) : 0), 0),
      rows: preview.rows,
    });
  }

  const result = await importStatementCsv(db, text, fileRef, c.get("user").id, suggestionContext(c));
  const outcome = outcomeFor(result.inserted);
  const message = !recognised ? "We could not recognise a NayaPay statement. We looked for Date or Timestamp, Description or Merchant, and Amount, Debit or Credit columns. Rows were saved for review; upload the original NayaPay CSV or correct them in Transactions." : outcome === "statement_all_duplicates" ? "All rows were already imported. No new transactions were added." :
    `${parsedCount} of ${rows.length} rows parsed. ${rows.length - parsedCount} rows need review. Open Transactions and select Needs review to correct them.`;
  return c.json({ ...result, fileRef, outcome, message, parsed: parsedCount, total: rows.length, quarantined: rows.length - parsedCount }, 201);
})
  // Undo an upload. See undoStatementImport for the safe rule (only rows nobody has touched since; the rest are kept and counted).
  .delete("/:fileRef", async (c) => {
    const fileRef = c.req.param("fileRef");
    if (!/^[0-9a-f]{64}$/.test(fileRef)) return legacyError(c, "That upload reference is not valid.", 400, "statement_ref_invalid");
    const result = await undoStatementImport(drizzle(c.env.DB), fileRef, c.get("user").id);
    if (!result) return legacyError(c, "We could not find an upload with that reference.", 404, "statement_not_found");
    return c.json({ fileRef, ...result });
  });
