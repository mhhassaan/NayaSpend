import { and, desc, eq, isNull, isNotNull, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { logError } from "../errors";
import { transactions } from "../db/schema";
import { GmailApiError, type GmailClient } from "../adapters/gmailClient";
import { PARSER_VERSION, buildCommittedRow, capturedLogo, categoryFor } from "../adapters/gmailAdapter";
import { decideScope, isNayaPaySender } from "../adapters/nayapayScope";
import { parseNayaPayEmail } from "../adapters/parseNayaPayEmail";
import { normalize } from "./categorizationEngine";
import { runDedupCheck } from "./dedupEngine";
import { queueSuggestions, type SuggestionOptions } from "./llmSuggestionService";
import { refreshSubscriptions } from "./subscriptionService";
import { applyBillEvents, type BillEvent } from "./billNotices";
import { karachiDateFromMs, karachiToday } from "../utils/karachiDate";

// Re-read of pending email rows. Capture quarantines an email the parser could not read (for
// example "You got Rs. 1,000 from ..." with no amount, or a template that was not supported yet).
// Parsers get better, so after a clean sweep a few of the user's untouched pending email rows are
// fetched again and run through today's scope rule and parser. A row that now parses with high
// confidence is completed in place (amount, direction, vendor, date, category, logo) and committed,
// exactly as a fresh capture would have stored it; the rest are marked so they are not retried
// until PARSER_VERSION changes.
//
// "Untouched" (every condition must hold; anything else is the user's data and is never changed):
//   - source gmail_email, still pending_review, not deleted, has a Gmail message id
//   - amount is still 0 and category is still Uncategorized (what quarantine stores)
//   - suggestion_status is NULL or 'pending': every user edit, category change, dismissal, delete
//     and resolve in routes/transactions.ts sets it to 'dismissed', so a row with any of those is skipped
//   - vendor is what capture stored (provenance.capturedVendor; rows from before that field existed
//     must still carry the sender header NayaPay stamped, which a typed vendor never does)
//   - date is what capture stored (provenance.capturedDate, else the Karachi date of provenance.receivedAt)
//   - provenance holds a quarantineReason (it was quarantined by capture, not pending for another reason)
// The write is guarded by the same conditions plus "provenance unchanged since it was read", so an
// edit that lands between the read and the write wins.
//
// Due: max(provenance.parserVersion, provenance.rereadParserVersion) < PARSER_VERSION.
export const REREAD_LIMIT = 10;
// Candidates read per run before the untouched filter; a block of edited rows must not starve older ones.
const CANDIDATE_SCAN = 50;

export type RereadResult = {
  /** Messages fetched and examined. */
  checked: number;
  committed: number;
  /** Fetched, still not readable with high confidence: marked with the parser version. */
  unparsed: number;
  /** The current scope rule or parser says it is not a transaction (skip, not NayaPay, authorization): marked. */
  ruledOut: number;
  /** Gmail 404: marked, left pending. */
  notFound: number;
  /** Parsed fine, but the user edited the row after it was read, so nothing was written. */
  edited: number;
  /** Every getMessage call made (examined + 404 + the one that failed). */
  fetches: number;
  stopped: boolean;
};

type Row = typeof transactions.$inferSelect;
type Provenance = Record<string, unknown>;

function readProvenance(row: Row): Provenance | null {
  try {
    const value: unknown = JSON.parse(row.provenance);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Provenance : null;
  } catch { return null; }
}

function isUntouched(row: Row, prov: Provenance): boolean {
  if (typeof prov.quarantineReason !== "string") return false;
  if (row.suggestionStatus !== null && row.suggestionStatus !== "pending") return false;
  if (row.vendorNormalized !== normalize(row.vendorRaw)) return false;
  const vendorOk = typeof prov.capturedVendor === "string" ? row.vendorRaw === prov.capturedVendor : isNayaPaySender(row.vendorRaw);
  if (!vendorOk) return false;
  const receivedMs = typeof prov.receivedAt === "string" ? Date.parse(prov.receivedAt) : NaN;
  const capturedDate = typeof prov.capturedDate === "string" ? prov.capturedDate : Number.isNaN(receivedMs) ? null : karachiDateFromMs(receivedMs);
  return capturedDate === null || row.date === capturedDate;
}

const emptyResult = (): RereadResult => ({ checked: 0, committed: 0, unparsed: 0, ruledOut: 0, notFound: 0, edited: 0, fetches: 0, stopped: false });

/**
 * Re-read up to `min(REREAD_LIMIT, fetchBudget)` due, untouched pending email rows, newest first. Every
 * getMessage call counts against `fetchBudget` (what is left of the run's Gmail fetch budget). A 404
 * marks the row and leaves it pending; any other error stops the run without marking so the row is
 * retried next time. Never throws.
 */
export async function runPendingReread(
  db: DrizzleD1Database, client: GmailClient, userId: number, fetchBudget: number, options?: SuggestionOptions
): Promise<RereadResult> {
  const result = emptyResult();
  const limit = Math.min(REREAD_LIMIT, Math.floor(fetchBudget));
  if (limit <= 0) return result;
  try {
    const candidates = await db.select().from(transactions)
      .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), eq(transactions.reviewStatus, "pending_review"),
        isNull(transactions.deletedAt), isNotNull(transactions.gmailMessageId), eq(transactions.amount, 0), eq(transactions.category, "Uncategorized"),
        or(isNull(transactions.suggestionStatus), eq(transactions.suggestionStatus, "pending")),
        sql`CASE WHEN json_valid(${transactions.provenance}) THEN COALESCE(json_extract(${transactions.provenance}, '$.rereadParserVersion'), json_extract(${transactions.provenance}, '$.parserVersion'), 0) ELSE ${PARSER_VERSION} END < ${PARSER_VERSION}`))
      .orderBy(desc(transactions.date), desc(transactions.id)).limit(CANDIDATE_SCAN);

    const due: { row: Row; prov: Provenance }[] = [];
    for (const row of candidates) {
      const prov = readProvenance(row);
      if (prov && isUntouched(row, prov)) due.push({ row, prov });
      if (due.length >= limit) break;
    }

    const now = new Date().toISOString();
    const updates: { row: Row; run: BatchItem<"sqlite">; commit: boolean; bill?: BillEvent }[] = [];
    const guard = (row: Row) => and(eq(transactions.id, row.id), eq(transactions.userId, userId), isNull(transactions.deletedAt),
      eq(transactions.reviewStatus, "pending_review"), eq(transactions.amount, 0), eq(transactions.category, "Uncategorized"),
      eq(transactions.vendorRaw, row.vendorRaw), eq(transactions.date, row.date), eq(transactions.provenance, row.provenance),
      or(isNull(transactions.suggestionStatus), eq(transactions.suggestionStatus, "pending")));
    const mark = (row: Row, prov: Provenance, outcome: string, extra: Provenance = {}, logo?: string) => {
      const provenance = JSON.stringify({ ...prov, ...extra, rereadParserVersion: PARSER_VERSION, rereadAt: now, rereadOutcome: outcome });
      updates.push({ row, commit: false, run: db.update(transactions).set({ provenance, ...(row.logoFileId === null && logo !== undefined ? { logoFileId: logo } : {}) }).where(guard(row)).returning({ id: transactions.id }) as unknown as BatchItem<"sqlite"> });
    };

    for (const { row, prov } of due) {
      result.fetches++;
      let message;
      try {
        message = await client.getMessage(row.gmailMessageId!);
      } catch (err) {
        if (err instanceof GmailApiError && err.status === 404) { mark(row, prov, "message_not_found", {}, ""); result.notFound++; continue; }
        logError("capture.reread", err, { userId });
        result.stopped = true;
        break;
      }
      result.checked++;

      const scope = decideScope(message);
      if (!scope.inScope) { mark(row, prov, `out_of_scope:${scope.reason}`, {}, capturedLogo(message) ?? undefined); result.ruledOut++; continue; }
      if (scope.kind === "authorization") { mark(row, prov, "authorization", {}, capturedLogo(message) ?? undefined); result.ruledOut++; continue; }

      const parsed = parseNayaPayEmail(message);
      if (parsed.confidence === "skip") { mark(row, prov, `skip:${parsed.code}`, {}, capturedLogo(message) ?? undefined); result.ruledOut++; continue; }
      if (parsed.confidence === "low") { mark(row, prov, "unparsed", { quarantineReason: parsed.reason }, capturedLogo(message) ?? undefined); result.unparsed++; continue; }

      const category = await categoryFor(db, userId, parsed);
      const built = buildCommittedRow(message, category, parsed);
      const { quarantineReason, capturedVendor, capturedDate, expectedDirection, ...kept } = prov;
      const provenance = JSON.stringify({
        ...kept, ...JSON.parse(built.provenance as string),
        rereadParserVersion: PARSER_VERSION, rereadAt: now, rereadOutcome: "committed", rereadFrom: quarantineReason,
      });
      const bill: BillEvent | undefined = parsed.kind === "bill_paid"
        ? { type: "paid", messageId: row.gmailMessageId!, receivedMs: Number(message.internalDate) || 0, vendor: parsed.vendorRaw, date: parsed.date } : undefined;
      updates.push({ row, commit: true, bill, run: db.update(transactions).set({
        amount: built.amount, date: built.date, occurredAt: built.occurredAt, vendorRaw: built.vendorRaw, vendorNormalized: built.vendorNormalized, category,
        reviewStatus: "committed", logoFileId: built.logoFileId, provenance, suggestion: null, suggestionStatus: null,
      }).where(guard(row)).returning({ id: transactions.id }) as unknown as BatchItem<"sqlite"> });
    }

    const committedIds: number[] = [];
    const billEvents: BillEvent[] = [];
    if (updates.length > 0) {
      const batch = await db.batch(updates.map((u) => u.run) as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]) as { id: number }[][];
      // A guarded update that matched nothing means the user edited the row in the meantime: it is theirs now.
      updates.forEach((u, i) => { if (u.commit && batch[i].length > 0) { committedIds.push(u.row.id); if (u.bill) billEvents.push(u.bill); } });
    }
    result.committed = committedIds.length;
    result.edited = updates.filter((u) => u.commit).length - committedIds.length;

    // A bill payment that is only now readable marks its bill paid, once: only a row this run moved out of review counts.
    if (billEvents.length > 0) {
      try { await applyBillEvents(db, userId, billEvents); } catch (err) { logError("capture.bills", err, { userId }); }
    }

    if (committedIds.length > 0) {
      await queueSuggestions(db, userId, committedIds, options);
      // Same hand-off as a freshly captured row: pair with a statement row, then refresh subscriptions.
      for (const id of committedIds) {
        try { await runDedupCheck(db, id); } catch (err) { logError("capture.dedup", err, { userId }); }
      }
      try { await refreshSubscriptions(db, userId, karachiToday()); } catch (err) { logError("capture.subscriptions", err, { userId }); }
    }
  } catch (err) {
    logError("capture.reread", err, { userId });
    result.stopped = true;
  }
  console.log(JSON.stringify({ path: "reread", checked: result.checked, committed: result.committed, unparsed: result.unparsed, ruledOut: result.ruledOut, notFound: result.notFound, edited: result.edited, fetches: result.fetches, stopped: result.stopped }));
  return result;
}
