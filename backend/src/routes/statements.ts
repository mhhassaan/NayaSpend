import { legacyError, requestErrorHandler } from "../errors";
import { suggestionContext } from "../services/suggestionContext";
import type { SuggestionEnv } from "../services/llmSuggestionService";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { hasStatementHeaders, importStatementCsv, parseStatementCsv } from "../adapters/statementAdapter";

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
  const result = await importStatementCsv(db, text, fileRef, c.get("user").id, suggestionContext(c));

  const parsedCount = rows.filter(row => row.confidence === "high").length;
  const outcome = !recognised ? "statement_unrecognised" : result.inserted === 0 ? "statement_all_duplicates" : parsedCount === 0 ? "statement_zero_parsed" : parsedCount < rows.length ? "statement_partial" : "statement_imported";
  const message = !recognised ? "We could not recognise a NayaPay statement. We looked for Date or Timestamp, Description or Merchant, and Amount, Debit or Credit columns. Rows were saved for review; upload the original NayaPay CSV or correct them in Transactions." : outcome === "statement_all_duplicates" ? "All rows were already imported. No new transactions were added." :
    `${parsedCount} of ${rows.length} rows parsed. ${rows.length - parsedCount} rows need review. Open Transactions and select Needs review to correct them.`;
  return c.json({ ...result, outcome, message, parsed: parsedCount, total: rows.length, quarantined: rows.length - parsedCount }, 201);
});
