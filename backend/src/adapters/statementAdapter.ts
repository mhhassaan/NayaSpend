import { logError } from "../errors";
import { queueSuggestions, type SuggestionOptions } from "../services/llmSuggestionService";
import Papa from "papaparse";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { transactions } from "../db/schema";
import { categorize, normalize } from "../services/categorizationEngine";
import { previewEmailMatches, runDedupCheck } from "../services/dedupEngine";

export type ParsedCsvRow =
  | { rowIndex: number; confidence: "high"; amountCents: number; date: string; vendorRaw: string }
  | { rowIndex: number; confidence: "low"; reason: string };

const DATE_HEADER_PATTERN = /date|timestamp/i;
const VENDOR_HEADER_PATTERN = /desc|memo|vendor|merchant/i;
const AMOUNT_HEADER_PATTERN = /amount|debit|credit/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Strict on purpose: after stripping currency symbols/commas/parens, what
// remains must be exactly an optionally-signed number with at most 2
// decimal places. This rejects "12abc", "1.2.3", a trailing "-" or "DR"/
// "CR" suffix, and 3+ decimal digits -- all of which `parseFloat` alone
// would accept by ignoring trailing garbage, silently committing a wrong
// amount instead of quarantining it.
const STRICT_AMOUNT_PATTERN = /^-?\d+(\.\d{1,2})?$/;

function findHeader(headers: string[], pattern: RegExp): string | undefined {
  return headers.find((h) => pattern.test(h));
}

function parseAmountToCents(raw: string): number | null {
  const trimmed = raw.trim().replace(/^\+/, "");
  const isParenthesized = /^\(.*\)$/.test(trimmed);
  const unwrapped = trimmed.replace(/[()]/g, "").trim();
  // Currency markers only ever appear as a prefix in the formats this
  // adapter claims to support ("Rs. 1,250.00", "PKR 500") -- stripping
  // them as a prefix (rather than a bare \b-bounded substring, which
  // fails to match "Rs." immediately before a space) handles the actual
  // NayaPay/bank notation.
  const withoutCurrency = unwrapped.replace(/^(Rs\.?|PKR)\s*/i, "").replace(/[$,]/g, "");

  if (!STRICT_AMOUNT_PATTERN.test(withoutCurrency)) return null;

  const value = Number.parseFloat(withoutCurrency);
  const signedValue = isParenthesized ? -Math.abs(value) : value;
  const cents = Math.round(signedValue * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

const MONTH_ABBREVIATIONS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};
// NayaPay's real export timestamps look like "01 Oct 2026 03:32 PM" --
// day, a textual month, year, optionally followed by a time. Only the
// date portion is kept (transactions.date is a date, not a timestamp).
const DD_MON_YYYY_PATTERN = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})\b/;

function normalizeIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (ISO_DATE_PATTERN.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed ? trimmed : null;
  }

  const match = trimmed.match(DD_MON_YYYY_PATTERN);
  if (!match) return null;
  const [, day, monthName, year] = match;
  const month = MONTH_ABBREVIATIONS[monthName.slice(0, 3).toLowerCase()];
  if (!month) return null;
  return normalizeIsoDate(`${year}-${month}-${day.padStart(2, "0")}`);
}

// A real NayaPay export's transaction table doesn't start on line 1 --
// it's preceded by ~10 lines of account-summary preamble (customer name,
// address, account number, IBAN, opening/closing balance, ...). None of
// those lines contain embedded newlines, so a plain line split is safe
// here purely to locate the real header row; the actual data (which can
// have multi-line quoted DESCRIPTION fields) is still parsed by papaparse
// from that point on.
function findHeaderLineIndex(csvText: string): number {
  const lines = csvText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const fields = lines[i].split(",").map((f) => f.trim());
    const hasDate = fields.some((f) => DATE_HEADER_PATTERN.test(f));
    const hasVendor = fields.some((f) => VENDOR_HEADER_PATTERN.test(f));
    const hasAmount = fields.some((f) => AMOUNT_HEADER_PATTERN.test(f));
    if (hasDate && hasVendor && hasAmount) return i;
  }
  return -1;
}

export function hasStatementHeaders(csvText: string): boolean {
  return findHeaderLineIndex(csvText) >= 0;
}

export function parseStatementCsv(csvText: string, _fileRef: string): ParsedCsvRow[] {
  const headerLineIndex = findHeaderLineIndex(csvText);
  const tableText =
    headerLineIndex <= 0 ? csvText : csvText.split(/\r?\n/).slice(headerLineIndex).join("\n");

  const parsed = Papa.parse<Record<string, string>>(tableText, {
    header: true,
    skipEmptyLines: true,
  });

  const headers = parsed.meta.fields ?? [];
  const dateHeader = findHeader(headers, DATE_HEADER_PATTERN);
  const vendorHeader = findHeader(headers, VENDOR_HEADER_PATTERN);
  const amountHeader = findHeader(headers, AMOUNT_HEADER_PATTERN);

  if (!dateHeader || !vendorHeader || !amountHeader) {
    return parsed.data.map((_, rowIndex) => ({
      rowIndex,
      confidence: "low" as const,
      reason: "unrecognized columns",
    }));
  }

  const rowsWithFieldErrors = new Set(
    parsed.errors.filter((e) => e.row !== undefined).map((e) => e.row as number)
  );

  return parsed.data.map((row, rowIndex) => {
    if (rowsWithFieldErrors.has(rowIndex)) {
      return { rowIndex, confidence: "low" as const, reason: "malformed row (field count mismatch)" };
    }

    const amountCents = parseAmountToCents(row[amountHeader] ?? "");
    if (amountCents === null) {
      return { rowIndex, confidence: "low" as const, reason: "unparseable amount" };
    }

    const date = normalizeIsoDate(row[dateHeader] ?? "");
    if (date === null) {
      return { rowIndex, confidence: "low" as const, reason: "unparseable date" };
    }

    const vendorRaw = row[vendorHeader]?.split(/\r?\n/)[0]?.trim();
    if (!vendorRaw) {
      return { rowIndex, confidence: "low" as const, reason: "missing vendor/description" };
    }

    return { rowIndex, confidence: "high" as const, amountCents, date, vendorRaw };
  });
}

// ---------------------------------------------------------------------------
// Statement row keys (per user, built from the row's own content)
//
// A row's identity used to be "<fileRef>:<rowIndex>", so the same purchase in an
// overlapping statement exported as a different file (another date range, hence another
// file hash) was added twice. The key is now the row's content:
//
//   high-confidence row  c1|<date>|<signed amount in cents>|<normalised description>|<n>
//   unreadable row       u1|<normalised raw cells>|<n>
//
// "normalised" is trimmed, lower-cased, inner whitespace collapsed, cut to 200 characters.
// <n> is the occurrence index among identical rows IN THIS FILE (0, 1, 2 ... in file order).
//
// Collision trade-off. Two genuinely identical purchases (same day, amount and description)
// in one file get n = 0 and 1, so they stay two rows. Across files the key carries no file
// identity, so the n-th identical row of any file is "the same row" as the n-th identical row
// of an earlier one. That is what makes overlapping statements dedupe, and it has one cost:
// if a later file reports FEWER identical rows than an earlier one for the same day, the
// missing ones are simply not re-added, and if it reports more, only the extra ones are new.
// Uniqueness is per user (user_id, statement_row_key), so two users uploading the same file
// never see each other's rows.
//
// Rows imported before this change keep their old "<fileRef>:<rowIndex>" key. They are still
// recognised: a row counts as already there if the user holds an old-style row with the same
// date, amount and normalised description (as many times as the file repeats it), or the old
// key of this very file (that also covers old unreadable rows on an identical re-upload).
// ---------------------------------------------------------------------------

const KEY_TEXT_MAX = 200;
const OLD_STYLE_KEY = /^[0-9a-f]{64}:\d+$/;

/** Trimmed, lower-cased, whitespace-collapsed, bounded: the comparable form of a description or raw row. */
export function keyText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, KEY_TEXT_MAX);
}

const contentOf = (date: string, amountCents: number, description: string) => `${date}|${amountCents}|${keyText(description)}`;

/** One key per parsed row, in row order. `rawRows` is aligned with `rows` (the file's cells, used for unreadable rows). */
export function statementRowKeys(rows: ParsedCsvRow[], rawRows: Record<string, string>[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const content = row.confidence === "high"
      ? `c1|${contentOf(row.date, row.amountCents, row.vendorRaw)}`
      : `u1|${keyText(Object.values(rawRows[row.rowIndex] ?? {}).map((v) => String(v ?? "")).join("|"))}`;
    const n = seen.get(content) ?? 0;
    seen.set(content, n + 1);
    return `${content}|${n}`;
  });
}

const provenanceField = (path: string) =>
  sql<string | number | null>`CASE WHEN json_valid(${transactions.provenance}) THEN json_extract(${transactions.provenance}, ${path}) END`;

/**
 * What this user already holds, read once per upload (one query). `isAlready(position)` is the single
 * rule the dry run and the real import share.
 */
async function loadExisting(db: DrizzleD1Database, userId: number, fileRef: string, rows: ParsedCsvRow[], rawRows: Record<string, string>[]) {
  const held = await db
    .select({
      key: transactions.statementRowKey, amount: transactions.amount, date: transactions.date, vendor: transactions.vendorRaw, reviewStatus: transactions.reviewStatus,
      origAmount: provenanceField("$.original.amount"), origDate: provenanceField("$.original.date"), origVendor: provenanceField("$.original.vendorRaw"),
    })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "statement_import"), isNotNull(transactions.statementRowKey)));

  const keys = new Set<string>();
  const oldContent = new Map<string, number>();
  for (const r of held) {
    const key = r.key as string;
    keys.add(key);
    if (!OLD_STYLE_KEY.test(key)) continue;
    // What the upload wrote (provenance.original), so a row the user edited since still counts. Without it only a committed row can be read.
    const hasOriginal = r.origAmount !== null && r.origDate !== null && r.origVendor !== null;
    if (!hasOriginal && r.reviewStatus !== "committed") continue;
    const content = hasOriginal ? contentOf(String(r.origDate), Number(r.origAmount), String(r.origVendor)) : contentOf(r.date, r.amount, r.vendor);
    oldContent.set(content, (oldContent.get(content) ?? 0) + 1);
  }

  const rowKeys = statementRowKeys(rows, rawRows);
  const occurrence = (key: string) => Number(key.slice(key.lastIndexOf("|") + 1));
  const already = rows.map((row, i) => {
    if (keys.has(rowKeys[i]) || keys.has(`${fileRef}:${row.rowIndex}`)) return true;
    if (row.confidence !== "high") return false;
    return (oldContent.get(contentOf(row.date, row.amountCents, row.vendorRaw)) ?? 0) > occurrence(rowKeys[i]);
  });
  return { rowKeys, isAlready: (position: number) => already[position] };
}

function readRawRows(csvText: string): Record<string, string>[] {
  const tableText = csvText.split(/\r?\n/).slice(Math.max(0, findHeaderLineIndex(csvText))).join("\n");
  return Papa.parse<Record<string, string>>(tableText, { header: true, skipEmptyLines: true }).data;
}

/** What the person sees for a row we cannot read: a plain reason, never the parser's internal wording. */
function plainReason(reason: string, raw: Record<string, string> | undefined): string {
  const pick = (pattern: RegExp) => {
    const key = Object.keys(raw ?? {}).find((h) => pattern.test(h));
    return key ? String(raw?.[key] ?? "").split(/\r?\n/)[0].trim().slice(0, 40) : "";
  };
  if (reason === "unparseable amount") return `The amount "${pick(AMOUNT_HEADER_PATTERN)}" isn't a number we can read. Amounts look like -1,250 or 1250.50.`;
  if (reason === "unparseable date") return `The date "${pick(DATE_HEADER_PATTERN)}" isn't recognised. Use 2026-11-27 or 27 Nov 2026.`;
  if (reason === "missing vendor/description") return "The description is empty, so we can't tell who it was for.";
  if (reason.startsWith("malformed")) return "This row has more or fewer values than the heading, usually a stray comma in the description.";
  return "We couldn't find Date, Description and Amount columns in this file.";
}

export type StatementRowOutcome = "new" | "matched" | "already" | "unreadable";
export type StatementPreviewRow = {
  rowIndex: number;
  outcome: StatementRowOutcome;
  date?: string;
  vendor?: string;
  amountCents?: number;
  /** unreadable rows: why, in plain words */
  reason?: string;
  /** unreadable rows: the first few raw values, so the row can be found in the file */
  excerpt?: string;
  /** matched rows: the email this row would be paired with in Dedup Review */
  email?: { vendor: string; date: string; logoFileId: string | null };
};
export type StatementCounts = {
  /** rows in the file */
  total: number;
  /** saved as real transactions (includes `matched`) */
  added: number;
  /** of `added`: paired with an email you already have, waiting in Dedup Review */
  matched: number;
  /** skipped: this row key is already in NayaSpend */
  alreadyThere: number;
  /** rows we could not read, saved under Needs review */
  needsReview: number;
};

function excerptOf(raw: Record<string, string> | undefined): string {
  return Object.entries(raw ?? {})
    .filter(([k]) => !/balance|type/i.test(k))
    .map(([k, v]) => `${k}: ${String(v ?? "").split(/\r?\n/)[0].slice(0, 40) || "empty"}`)
    .join(" · ")
    .slice(0, 240);
}

/**
 * Dry run: the same parse and the same matching as importStatementCsv, writing nothing. Per row it says whether the upload would
 * add it (new), add it and pair it with an email (matched), skip it because its row key exists (already) or save it under Needs
 * review (unreadable). Reads only this user's own rows. A row is "already" under the same rule as the real import: its content key
 * exists for this user, or this user holds an older-format row with the same date, amount and description (see the key notes above).
 */
export async function previewStatementCsv(
  db: DrizzleD1Database,
  csvText: string,
  fileRef: string,
  userId: number
): Promise<{ counts: StatementCounts; rows: StatementPreviewRow[] }> {
  const parsed = parseStatementCsv(csvText, fileRef);
  const rawRows = readRawRows(csvText);
  const existing = await loadExisting(db, userId, fileRef, parsed, rawRows);

  const fresh = parsed.filter((_, i) => !existing.isAlready(i));
  const matches = await previewEmailMatches(
    db,
    userId,
    fresh.flatMap((r) => (r.confidence === "high" ? [{ key: r.rowIndex, date: r.date, amount: r.amountCents, vendorNormalized: normalize(r.vendorRaw) }] : []))
  );

  const counts: StatementCounts = { total: parsed.length, added: 0, matched: 0, alreadyThere: 0, needsReview: 0 };
  const rows = parsed.map((r, i): StatementPreviewRow => {
    const known = r.confidence === "high" ? { date: r.date, vendor: r.vendorRaw, amountCents: r.amountCents } : {};
    if (existing.isAlready(i)) {
      counts.alreadyThere++;
      return r.confidence === "high"
        ? { rowIndex: r.rowIndex, outcome: "already", ...known }
        : { rowIndex: r.rowIndex, outcome: "already", reason: plainReason(r.reason, rawRows[r.rowIndex]), excerpt: excerptOf(rawRows[r.rowIndex]) };
    }
    if (r.confidence === "low") {
      counts.needsReview++;
      return { rowIndex: r.rowIndex, outcome: "unreadable", reason: plainReason(r.reason, rawRows[r.rowIndex]), excerpt: excerptOf(rawRows[r.rowIndex]) };
    }
    counts.added++;
    const match = matches.get(r.rowIndex);
    if (match) {
      counts.matched++;
      return { rowIndex: r.rowIndex, outcome: "matched", ...known, email: { vendor: match.vendor, date: match.date, logoFileId: match.logoFileId } };
    }
    return { rowIndex: r.rowIndex, outcome: "new", ...known };
  });
  return { counts, rows };
}

export async function importStatementCsv(
  db: DrizzleD1Database,
  csvText: string,
  fileRef: string,
  userId: number,
  suggestions?: SuggestionOptions
): Promise<{ imported: number; inserted: number } & StatementCounts> {
  const rows = parseStatementCsv(csvText, fileRef);
  const insertedIds: number[] = [];
  const rawRows = readRawRows(csvText);
  let matched = 0;
  let needsReview = 0;
  const existing = await loadExisting(db, userId, fileRef, rows, rawRows);

  for (const [position, row] of rows.entries()) {
    // Idempotent per user on the row's content (see the key notes above): re-importing the same file
    // (a retry after a partial failure, an accidental double submit) or an overlapping one inserts
    // nothing for a row this user already has. This is the same rule the dry run reports. The unique
    // index on (user_id, statement_row_key) still backstops a concurrent upload.
    if (existing.isAlready(position)) continue;
    const statementRowKey = existing.rowKeys[position];

    if (row.confidence === "high") {
      const category = await categorize(db, row.vendorRaw, userId);
      const [inserted] = await db
        .insert(transactions)
        .values({
          userId,
          amount: row.amountCents,
          date: row.date,
          vendorRaw: row.vendorRaw,
          vendorNormalized: normalize(row.vendorRaw),
          category,
          source: "statement_import",
          reviewStatus: "committed",
          // `original` is what this upload wrote. Undo (undoStatementImport) only removes a row that still equals it.
          provenance: JSON.stringify({ fileRef, rowIndex: row.rowIndex, original: { amount: row.amountCents, date: row.date, vendorRaw: row.vendorRaw, category } }),
          statementRowKey,
        })
        .onConflictDoNothing({ target: [transactions.userId, transactions.statementRowKey] })
        .returning({ id: transactions.id });
      if (inserted) {
        insertedIds.push(inserted.id);
        try {
          const outcome = await runDedupCheck(db, inserted.id);
          if (outcome.matched) matched++;
        } catch (err) {
          logError("statement.dedup", err, { userId });
        }
      }
    } else {
      const [inserted] = await db
        .insert(transactions)
        .values({
          userId,
          amount: 0,
          date: new Date().toISOString().slice(0, 10),
          vendorRaw: "(unrecognized)",
          vendorNormalized: "(unrecognized)",
          category: "Uncategorized",
          source: "statement_import",
          reviewStatus: "pending_review",
          provenance: JSON.stringify({
            fileRef,
            rowIndex: row.rowIndex,
            quarantineReason: row.reason,
            bodyExcerpt: JSON.stringify(rawRows[row.rowIndex] ?? {}).slice(0, 1500),
          }),
          statementRowKey,
        })
        .onConflictDoNothing({ target: [transactions.userId, transactions.statementRowKey] })
        .returning({ id: transactions.id });
      if (inserted) {
        insertedIds.push(inserted.id);
        needsReview++;
      }
    }
  }

  await queueSuggestions(db, userId, insertedIds, suggestions);
  return {
    imported: rows.length,
    inserted: insertedIds.length,
    total: rows.length,
    added: insertedIds.length - needsReview,
    matched,
    alreadyThere: rows.length - insertedIds.length,
    needsReview,
  };
}

export type UndoResult = {
  /** rows taken out of the ledger */
  removed: number;
  /** rows from this upload left alone because they were changed since (see the rule below) */
  kept: number;
  /** emails whose Dedup Review pairing was cleared because their statement row was removed */
  pairsReset: number;
};

/**
 * Undo an upload: soft-delete the rows it added, but only the ones nobody has touched since. The safe rule, per row of this
 * user's statement_import rows whose provenance.fileRef is `fileRef` (and that still hold a row key) and that are not already deleted:
 *   - a committed row is removed only if its amount, date, vendor and category still equal what the upload wrote (kept in
 *     provenance.original) and Dedup Review has not resolved it (dedupResolution is null or "pending");
 *   - an unreadable row (pending_review) is removed only if it is still pending_review with amount 0 and "(unrecognized)", i.e. not fixed yet;
 *   - a row from an upload made before provenance.original existed cannot be checked, so it is kept.
 * Everything else is kept and counted. A removed row is soft-deleted (deletedAt) and its row key is cleared, so the same file can be
 * uploaded again; provenance still records the file and row. A removed row that was paired with an email in Dedup Review
 * (still pending) clears the email's pairing too, so the email does not wait for a partner that is gone.
 * Returns null when this user has no rows from that file at all.
 */
export async function undoStatementImport(db: DrizzleD1Database, fileRef: string, userId: number): Promise<UndoResult | null> {
  // An upload's rows are the ones whose provenance names its fileRef (every statement row records it) and that still hold a
  // row key (undo clears the key). Row keys no longer carry the fileRef, and rows an earlier overlapping upload already added
  // belong to that upload, so they are not found here.
  const rows = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "statement_import"), isNotNull(transactions.statementRowKey), sql`${provenanceField("$.fileRef")} = ${fileRef}`));
  if (rows.length === 0) return null;

  const removable = rows.filter((row) => {
    if (row.deletedAt !== null) return false;
    if (row.dedupResolution !== null && row.dedupResolution !== "pending") return false;
    let provenance: { original?: { amount: number; date: string; vendorRaw: string; category: string } } = {};
    try { provenance = JSON.parse(row.provenance); } catch { /* unreadable provenance: cannot be checked */ }
    if (row.reviewStatus === "pending_review") return row.amount === 0 && row.vendorRaw === "(unrecognized)";
    const o = provenance.original;
    return !!o && o.amount === row.amount && o.date === row.date && o.vendorRaw === row.vendorRaw && o.category === row.category;
  });
  const kept = rows.filter((r) => r.deletedAt === null).length - removable.length;
  if (removable.length === 0) return { removed: 0, kept, pairsReset: 0 };

  const groups = [...new Set(removable.flatMap((r) => (r.dedupGroupId ? [r.dedupGroupId] : [])))];
  const ids = removable.map((r) => r.id);
  const now = new Date().toISOString();
  // D1 allows 100 bound parameters per statement, so work in slices.
  const slices = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / 80) }, (_, i) => list.slice(i * 80, i * 80 + 80));
  let pairsReset = 0;
  for (const chunk of slices(groups)) {
    const partners = await db
      .update(transactions)
      .set({ dedupGroupId: null, dedupResolution: null })
      .where(and(eq(transactions.userId, userId), inArray(transactions.dedupGroupId, chunk), eq(transactions.dedupResolution, "pending"), isNull(transactions.deletedAt), eq(transactions.source, "gmail_email")))
      .returning({ id: transactions.id });
    pairsReset += partners.length;
  }
  for (const chunk of slices(ids)) {
    await db
      .update(transactions)
      .set({ deletedAt: now, statementRowKey: null, dedupGroupId: null, dedupResolution: null, suggestion: null, suggestionStatus: "dismissed" })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, chunk)));
  }
  return { removed: ids.length, kept, pairsReset };
}
