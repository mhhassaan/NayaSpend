import { captureErrorDetail, captureErrorType, logError } from "../errors";
import { parseCardAuthorization } from "./parseCardAuthorization";
import { refreshSubscriptions } from "../services/subscriptionService";
import { queueSuggestions, type SuggestionOptions } from "../services/llmSuggestionService";
import { and, eq, inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { captureRuns, captureSkippedMessages, transactions, cardAuthorizations } from "../db/schema";
import { categorize, normalize } from "../services/categorizationEngine";
import { runDedupCheck } from "../services/dedupEngine";
import { GmailApiError, NAYAPAY_QUERY, NAYAPAY_SENDER_QUERY } from "./gmailClient";
import type { GmailClient, GmailMessage } from "./gmailClient";
import { defaultCategoryFor, parseNayaPayEmail, type ParsedTransaction, type QuarantineHint } from "./parseNayaPayEmail";
import { parseBillNotice } from "./parseBillNotice";
import { BILL_NOTICE_APPLIED, BILL_NOTICE_PENDING, BILL_NOTICE_UNPARSED, freshBillEvents, planBillChanges, type BillEvent } from "../services/billNotices";
import { decideScope, matchesNayaPayScope, subjectKey } from "./nayapayScope";
import { karachiDateFromInternalDate, karachiInstant, karachiToday } from "../utils/karachiDate";

// Re-exported so existing callers keep one import path; the rule itself lives in nayapayScope.ts.
export { matchesNayaPayScope };

// Live sweep: messages fetched per run. A Worker invocation is limited in
// subrequests (50 on the free plan), and a sweep also pays list calls, so the
// per-run fetch budget is deliberately small; whatever is left over is picked up
// by the next hourly tick (the sweep window only moves forward once it is empty).
export const DEFAULT_SWEEP_FETCH_BUDGET = 20;
const SWEEP_LIST_PAGE_SIZE = 100;
const SWEEP_MAX_LIST_PAGES = 5;
const SWEEP_FIRST_WINDOW_MS = 7 * 24 * 3_600_000;
// The window start trails the last complete sweep by a day so mail that Gmail
// indexed late is still listed; ids already stored are skipped without a fetch.
const SWEEP_OVERLAP_MS = 24 * 3_600_000;
// D1 allows 100 bound variables per statement; one is the user id.
const KNOWN_ID_CHUNK = 50;

// Backfill pages. Each message costs one sequential messages.get (about 0.7-0.8 s
// each on the measured local run: 50 messages took 35-39 s), so page size is
// really "seconds until the user sees numbers". The first page is kept small so
// the Capture Health card shows real totals within ~10 s; later pages are 25.
const FIRST_BACKFILL_PAGE_SIZE = 10;
const LATER_BACKFILL_PAGE_SIZE = 25;
const BODY_EXCERPT_LENGTH = 500;
const SUBJECT_STORE_LENGTH = 200;
// Bump whenever the parser or the scope rule starts reading emails it used to quarantine or skip:
// the post-sweep re-read (services/rereadPending.ts) retries each pending row once per version.
export const PARSER_VERSION = 3;

type TransactionInsert = typeof transactions.$inferInsert;
type SkipInsert = typeof captureSkippedMessages.$inferInsert;
type AuthorizationInsert = typeof cardAuthorizations.$inferInsert;

/** How a capture run ended. `partial`: some mail was handled but the run stopped on an error before the end. */
export type RunOutcome = "success" | "partial" | "failed";

async function getOrCreateCaptureRun(db: DrizzleD1Database, userId: number) {
  const [existing] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  if (existing) return existing;

  await db.insert(captureRuns).values({ userId, runStatus: "job_did_not_run" });
  const [created] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  return created;
}

/** When Gmail received the message (ISO), from its internalDate; omitted when Gmail gave no usable value. */
function receivedAtOf(message: GmailMessage): { receivedAt?: string } {
  const ms = Number(message.internalDate);
  return Number.isFinite(ms) && ms > 0 ? { receivedAt: new Date(ms).toISOString() } : {};
}

/** When the transaction happened: the receipt's printed Karachi time on its date, else when Gmail received it. */
export function occurredAtOf(message: GmailMessage, parsed?: Pick<ParsedTransaction, "date" | "time">): string | null {
  return (parsed?.time ? karachiInstant(parsed.date, parsed.time) : null) ?? receivedAtOf(message).receivedAt ?? null;
}

/** The client always reports a logo (id or null); null is stored as '' = "checked, none" so catch-up never refetches it. */
export function capturedLogo(message: GmailMessage): string | null {
  return message.logoFileId === undefined ? null : message.logoFileId ?? "";
}

export function buildCommittedRow(message: GmailMessage, category: string, parsed: ParsedTransaction): Omit<TransactionInsert, "userId"> {
  return {
    amount: parsed.direction === "out" ? -parsed.amountCents : parsed.amountCents,
    date: parsed.date,
    occurredAt: occurredAtOf(message, parsed),
    vendorRaw: parsed.vendorRaw,
    vendorNormalized: normalize(parsed.vendorRaw),
    category,
    source: "gmail_email",
    reviewStatus: "committed",
    gmailMessageId: message.id,
    logoFileId: capturedLogo(message),
    provenance: JSON.stringify({
      gmailMessageId: message.id,
      threadId: message.threadId,
      ...receivedAtOf(message),
      parserVersion: PARSER_VERSION,
      kind: parsed.kind,
      subject: message.subject,
      bodyExcerpt: message.bodyText.slice(0, BODY_EXCERPT_LENGTH),
    }),
  };
}

/** The category a freshly parsed email starts with (the user's own vendor rule still wins, see categorize). */
export function categoryFor(db: DrizzleD1Database, userId: number, parsed: Pick<ParsedTransaction, "kind" | "vendorRaw">): Promise<string> {
  return categorize(db, parsed.vendorRaw, userId, defaultCategoryFor(parsed));
}

// A quarantined row starts as the sender and the receive date, or, when the parser knows more
// (a refund: merchant, money in), from its hint. What capture stored is also written to
// provenance (capturedVendor/capturedDate) so the re-read can tell an untouched row from an edited one.
function buildQuarantinedRow(message: GmailMessage, reason: string, hint?: QuarantineHint): Omit<TransactionInsert, "userId"> {
  const vendorRaw = hint?.vendorRaw ?? message.from;
  const date = hint?.date ?? karachiDateFromInternalDate(message.internalDate) ?? karachiToday();
  return {
    amount: 0,
    date,
    occurredAt: occurredAtOf(message),
    vendorRaw,
    vendorNormalized: normalize(vendorRaw),
    category: "Uncategorized",
    source: "gmail_email",
    reviewStatus: "pending_review",
    gmailMessageId: message.id,
    logoFileId: capturedLogo(message),
    provenance: JSON.stringify({
      gmailMessageId: message.id,
      threadId: message.threadId,
      ...receivedAtOf(message),
      parserVersion: PARSER_VERSION,
      quarantineReason: reason,
      capturedVendor: vendorRaw,
      capturedDate: date,
      ...(hint ? { kind: hint.kind, expectedDirection: hint.direction } : {}),
      subject: message.subject,
      bodyExcerpt: message.bodyText.slice(0, BODY_EXCERPT_LENGTH),
    }),
  };
}

function skipRow(userId: number, message: Pick<GmailMessage, "id" | "subject">, reason: string): SkipInsert {
  return {
    userId, gmailMessageId: message.id, reason,
    subject: message.subject.slice(0, SUBJECT_STORE_LENGTH), subjectKey: subjectKey(message.subject),
    seenAt: new Date().toISOString(),
  };
}

type BuildResult = {
  rows: TransactionInsert[];
  authorizations: AuthorizationInsert[];
  skips: SkipInsert[];
  /** Bill notices read and payments captured in this chunk; they change the Bills page when the chunk commits. */
  billEvents: BillEvent[];
  committedCount: number;
  quarantinedCount: number;
  /** Messages fetched and examined (not 404s, not the one that aborted the run). */
  scannedCount: number;
  /** Transient fetch failures: 0 or 1, because the first one aborts the chunk. */
  fetchFailedCount: number;
  notFoundCount: number;
  /** Set when a non-404 fetch error stopped the chunk early. */
  abortError?: unknown;
  /** Newest receive time (ms) among messages that became a row or authorization. */
  newestReceiptMs: number | null;
};

// Shared by backfill and the sweep: fetch each message id, apply the one scope
// rule, parse it, and build what it should become. Never writes to D1 itself --
// callers insert the result as part of their own atomic checkpoint batch.
//
// Error classes (the audit's B1/B2): a 404 means the message is gone for good, so
// it is recorded as skipped and the chunk goes on. Anything else (429, 5xx,
// network, expired token) says Gmail may well have the mail, so the chunk stops
// here and the caller keeps its checkpoint where it was.
async function fetchAndBuildRows(db: DrizzleD1Database, client: GmailClient, userId: number, ids: string[]): Promise<BuildResult> {
  const result: BuildResult = { rows: [], authorizations: [], skips: [], billEvents: [], committedCount: 0, quarantinedCount: 0, scannedCount: 0, fetchFailedCount: 0, notFoundCount: 0, newestReceiptMs: null };
  const noteReceipt = (message: GmailMessage) => {
    const ms = Number(message.internalDate);
    if (Number.isFinite(ms)) result.newestReceiptMs = Math.max(result.newestReceiptMs ?? ms, ms);
  };

  for (const id of ids) {
    let message: GmailMessage;
    try {
      message = await client.getMessage(id);
    } catch (err) {
      if (err instanceof GmailApiError && err.status === 404) {
        logError("capture.message_gone", err, { userId });
        result.skips.push(skipRow(userId, { id, subject: "" }, "message_not_found"));
        result.notFoundCount++;
        continue;
      }
      logError("capture.message_fetch", err, { userId });
      result.abortError = err;
      result.fetchFailedCount++;
      break;
    }
    result.scannedCount++;

    const scope = decideScope(message);
    if (!scope.inScope) {
      result.skips.push(skipRow(userId, message, scope.reason));
      continue;
    }

    if (scope.kind === "authorization") {
      const authorization = parseCardAuthorization(message);
      if (authorization) {
        result.authorizations.push({ ...authorization, userId, gmailMessageId: message.id, createdAt: new Date().toISOString() });
        noteReceipt(message);
      } else {
        // Amountless authorizations can never enter transactions/review, but an
        // unparsable one is recorded so a template change shows up in the census.
        result.skips.push(skipRow(userId, message, "authorization_unparsed"));
      }
      continue;
    }

    // A bill notice is no transaction: it feeds the Bills page. Read, it is recorded as applied (which also keeps it from
    // being fetched again); unreadable, it is recorded with the reason so a template change shows up in the census.
    if (scope.kind === "bill") {
      const read = parseBillNotice(message);
      if (read.ok) {
        result.billEvents.push({ type: "notice", messageId: message.id, receivedMs: read.notice.receivedMs, notice: read.notice });
        result.skips.push(skipRow(userId, message, BILL_NOTICE_APPLIED));
      } else {
        result.skips.push(skipRow(userId, message, `${BILL_NOTICE_UNPARSED}:${read.code}`));
      }
      continue;
    }

    const parsed = parseNayaPayEmail(message);
    if (parsed.confidence === "skip") {
      result.skips.push(skipRow(userId, message, parsed.code));
    } else if (parsed.confidence === "high") {
      const category = await categoryFor(db, userId, parsed);
      result.rows.push({ ...buildCommittedRow(message, category, parsed), userId });
      if (parsed.kind === "bill_paid") result.billEvents.push({ type: "paid", messageId: message.id, receivedMs: Number(message.internalDate) || 0, vendor: parsed.vendorRaw, date: parsed.date });
      result.committedCount++;
      noteReceipt(message);
    } else {
      result.rows.push({ ...buildQuarantinedRow(message, parsed.reason, parsed.hint), userId });
      result.quarantinedCount++;
      noteReceipt(message);
    }
  }
  return result;
}

/** Ids this user already has a row, authorization or skip record for: swept mail is never fetched twice. */
async function loadKnownIds(db: DrizzleD1Database, userId: number, ids: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += KNOWN_ID_CHUNK) {
    const chunk = ids.slice(i, i + KNOWN_ID_CHUNK);
    const [rows, authorizations, skipped] = await Promise.all([
      db.select({ id: transactions.gmailMessageId }).from(transactions).where(and(eq(transactions.userId, userId), inArray(transactions.gmailMessageId, chunk))),
      db.select({ id: cardAuthorizations.gmailMessageId }).from(cardAuthorizations).where(and(eq(cardAuthorizations.userId, userId), inArray(cardAuthorizations.gmailMessageId, chunk))),
      db.select({ id: captureSkippedMessages.gmailMessageId }).from(captureSkippedMessages).where(and(eq(captureSkippedMessages.userId, userId), inArray(captureSkippedMessages.gmailMessageId, chunk))),
    ]);
    for (const row of [...rows, ...authorizations, ...skipped]) if (row.id) known.add(row.id);
  }
  return known;
}

type CheckpointValues = Partial<typeof captureRuns.$inferInsert>;

/** Newest of the stored last-receipt time and this chunk's newest receipt. */
function mergeLastReceipt(existing: string | null, newestMs: number | null): string | undefined {
  if (newestMs === null) return undefined;
  const current = existing ? Date.parse(existing) : NaN;
  return !Number.isNaN(current) && current >= newestMs ? undefined : new Date(newestMs).toISOString();
}

// One atomic D1 batch: every row, authorization and skip record built for this
// chunk plus the checkpoint update. A crash leaves zero partial writes and an
// unmoved checkpoint; a retry redoes the chunk, and the idempotent inserts
// absorb whatever was already stored. Dedup, LLM suggestions and subscription
// refresh run after the batch commits and can never undo the capture.
async function commitChunk(
  db: DrizzleD1Database, userId: number, runId: number, built: BuildResult, checkpoint: CheckpointValues, options?: SuggestionOptions
): Promise<void> {
  const insertStatements = built.rows.map((values) =>
    db.insert(transactions).values(values).onConflictDoNothing({ target: [transactions.userId, transactions.gmailMessageId] })
      .returning({ id: transactions.id, reviewStatus: transactions.reviewStatus })
  );
  const authorizationStatements = built.authorizations.map((values) =>
    db.insert(cardAuthorizations).values(values).onConflictDoNothing({ target: [cardAuthorizations.userId, cardAuthorizations.gmailMessageId] }).returning({ id: cardAuthorizations.id })
  );
  // Bills: a notice creates or moves a bill, a captured bill payment marks one paid. Planned before the batch (so "already
  // captured" can be told from "inserted now") and run inside it, so the bill change and the idempotency record
  // (the skip record, or the new transaction row) are committed together. If planning fails the notices go back to
  // "not looked at yet" for the catch-up and the capture itself carries on.
  let billStatements: BatchItem<"sqlite">[] = [];
  let skips = built.skips;
  if (built.billEvents.length > 0) {
    try {
      const fresh = await freshBillEvents(db, userId, built.billEvents);
      billStatements = (await planBillChanges(db, userId, fresh)).statements;
    } catch (err) {
      logError("capture.bills", err, { userId });
      skips = skips.map((skip) => (skip.reason === BILL_NOTICE_APPLIED ? { ...skip, reason: BILL_NOTICE_PENDING } : skip));
    }
  }
  const skipStatements = skips.map((values) =>
    db.insert(captureSkippedMessages).values(values).onConflictDoNothing({ target: [captureSkippedMessages.userId, captureSkippedMessages.gmailMessageId] })
  );
  const checkpointUpdate = db.update(captureRuns).set(checkpoint).where(and(eq(captureRuns.id, runId), eq(captureRuns.userId, userId)));

  const statements = [...insertStatements, ...authorizationStatements, ...skipStatements, ...billStatements, checkpointUpdate] as BatchItem<"sqlite">[];
  const batchResults = await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  const insertResults = batchResults.slice(0, insertStatements.length) as { id: number; reviewStatus: string }[][];
  await queueSuggestions(db, userId, insertResults.flat().map((row) => row.id), options);

  // Dedup-checking reads already-durable committed rows, only for rows this
  // call actually inserted. A failure here is logged, not thrown.
  for (const rows of insertResults) {
    for (const row of rows) {
      if (row.reviewStatus !== "committed") continue;
      try { await runDedupCheck(db, row.id); }
      catch (err) { logError("capture.dedup", err, { userId }); }
    }
  }
  if (built.committedCount || built.authorizations.length) {
    try { await refreshSubscriptions(db, userId, karachiToday()); }
    catch (error) { logError("capture.subscriptions", error, { userId }); }
  }
}

/** What a run that stopped on a fetch error records: `partial` if it still handled some mail, else a plain failure. */
function abortStatus(built: BuildResult): { runStatus: "partial" | "api_call_failed"; errorType: string; errorDetail: string } {
  const handled = built.rows.length + built.authorizations.length + built.skips.length;
  return { runStatus: handled > 0 ? "partial" : "api_call_failed", errorType: captureErrorType(built.abortError), errorDetail: captureErrorDetail(built.abortError) };
}

export type BackfillResult = { processed: number; nextPageToken: string | null; committed: number; quarantined: number; fetchFailed: number; skipped?: number; authorizationCount?: number };

export async function runBackfill(
  db: DrizzleD1Database,
  client: GmailClient,
  userId: number,
  options?: { maxMessagesPerChunk?: number } & SuggestionOptions
): Promise<BackfillResult> {
  const run = await getOrCreateCaptureRun(db, userId);
  const maxMessagesPerChunk = options?.maxMessagesPerChunk ?? (run.backfillPageToken ? LATER_BACKFILL_PAGE_SIZE : FIRST_BACKFILL_PAGE_SIZE);

  // backfillPageToken alone can't distinguish "backfill finished" from
  // "backfill never started" -- both leave it null. backfillCompletedAt
  // is the authoritative marker; once set, never contact Gmail again.
  if (run.backfillCompletedAt) {
    return { processed: 0, nextPageToken: null, committed: 0, quarantined: 0, fetchFailed: 0 };
  }

  const currentToken = run.backfillPageToken ?? undefined;
  const attemptedAt = new Date().toISOString();

  async function recordFailure(err: unknown, resumeToken: string | null): Promise<BackfillResult> {
    logError("capture.backfill", err, { userId });
    await db
      .update(captureRuns)
      .set({ lastAttemptedRun: attemptedAt, runStatus: "api_call_failed", errorType: captureErrorType(err), errorDetail: captureErrorDetail(err) })
      .where(and(eq(captureRuns.id, run.id), eq(captureRuns.userId, userId)));
    return { processed: 0, nextPageToken: resumeToken, committed: 0, quarantined: 0, fetchFailed: 0 };
  }

  let listResult: { messages: { id: string }[]; nextPageToken?: string };
  try {
    listResult = await client.listMessages(currentToken, maxMessagesPerChunk, NAYAPAY_QUERY);
  } catch (err) {
    return recordFailure(err, currentToken ?? null);
  }
  const { messages, nextPageToken } = listResult;

  const built = await fetchAndBuildRows(db, client, userId, messages.map((m) => m.id));
  const lastReceiptAt = mergeLastReceipt(run.lastReceiptAt, built.newestReceiptMs);

  // A fetch error other than 404 stops the chunk: rows already built are stored
  // (idempotent), but the page token stays put so the unfetched mail is listed
  // again, and the run is recorded with the real error type.
  const aborted = built.abortError !== undefined;
  const resolvedNextPageToken = aborted ? (currentToken ?? null) : (nextPageToken ?? null);
  const backfillFinished = !aborted && !nextPageToken;

  const checkpoint: CheckpointValues = aborted
    ? { lastAttemptedRun: attemptedAt, ...abortStatus(built), ...(lastReceiptAt ? { lastReceiptAt } : {}) }
    : {
        backfillPageToken: resolvedNextPageToken,
        backfillCompletedAt: backfillFinished ? attemptedAt : null,
        lastAttemptedRun: attemptedAt,
        lastSuccessfulRun: attemptedAt,
        runStatus: "success",
        errorDetail: null,
        errorType: null,
        ...(lastReceiptAt ? { lastReceiptAt } : {}),
      };
  await commitChunk(db, userId, run.id, built, checkpoint, options);

  console.log(JSON.stringify({
    path: "backfill", scanned: messages.length, committed: built.committedCount, quarantined: built.quarantinedCount,
    authorizationCount: built.authorizations.length, skipped: built.skips.length, notFound: built.notFoundCount, fetchFailed: built.fetchFailedCount,
  }));

  return {
    processed: built.committedCount + built.quarantinedCount + built.authorizations.length,
    ...(built.authorizations.length ? { authorizationCount: built.authorizations.length } : {}),
    skipped: built.skips.length,
    nextPageToken: resolvedNextPageToken,
    committed: built.committedCount,
    quarantined: built.quarantinedCount,
    fetchFailed: built.fetchFailedCount,
  };
}

export type SweepResult = {
  outcome: RunOutcome;
  processed: number;
  scanned: number;
  committed: number;
  quarantined: number;
  skipped: number;
  fetchFailed: number;
  /** True when the sweep listed and handled everything in its window, so the window moved forward. */
  complete: boolean;
  /** What is left of this run's Gmail message-fetch budget after the sweep's own fetches. */
  fetchBudgetLeft: number;
  authorizationCount?: number;
};

const EMPTY_SWEEP: Omit<SweepResult, "outcome" | "complete" | "fetchBudgetLeft"> = { processed: 0, scanned: 0, committed: 0, quarantined: 0, skipped: 0, fetchFailed: 0 };

/**
 * Live capture. Every tick lists NayaPay mail received since the sweep window
 * start (`from:nayapay.com after:<epoch>`), skips every id already stored (as a
 * row, authorization or skip record) without fetching it, and fetches the rest
 * under a small budget. Unlike the history cursor it replaced, it finds mail
 * regardless of labels, heals a long gap or a reconnect by itself (the window
 * simply starts earlier), never pins on one unfetchable message, and does not
 * wait for backfill to finish. Shares the scope rule, row building, idempotency
 * and post-commit steps with backfill.
 */
export async function runCaptureSweep(
  db: DrizzleD1Database,
  client: GmailClient,
  userId: number,
  options?: { maxMessagesPerChunk?: number } & SuggestionOptions
): Promise<SweepResult> {
  const fetchBudget = options?.maxMessagesPerChunk ?? DEFAULT_SWEEP_FETCH_BUDGET;
  const run = await getOrCreateCaptureRun(db, userId);
  const attemptedAtMs = Date.now();
  const attemptedAt = new Date(attemptedAtMs).toISOString();

  const storedWindow = run.sweepAfter ? Date.parse(run.sweepAfter) : NaN;
  const lastSuccess = run.lastSuccessfulRun ? Date.parse(run.lastSuccessfulRun) : NaN;
  const windowStartMs = !Number.isNaN(storedWindow) ? storedWindow
    : !Number.isNaN(lastSuccess) ? lastSuccess - SWEEP_OVERLAP_MS : attemptedAtMs - SWEEP_FIRST_WINDOW_MS;
  const query = `${NAYAPAY_SENDER_QUERY} after:${Math.floor(windowStartMs / 1000)}`;

  async function recordFailure(err: unknown): Promise<SweepResult> {
    logError("capture.sweep", err, { userId });
    await db.update(captureRuns)
      .set({ lastAttemptedRun: attemptedAt, runStatus: "api_call_failed", errorType: captureErrorType(err), errorDetail: captureErrorDetail(err) })
      .where(and(eq(captureRuns.id, run.id), eq(captureRuns.userId, userId)));
    return { ...EMPTY_SWEEP, outcome: "failed", complete: false, fetchBudgetLeft: 0 };
  }

  const listed: string[] = [];
  let pageToken: string | undefined;
  let listingComplete = false;
  try {
    for (let page = 0; page < SWEEP_MAX_LIST_PAGES; page++) {
      const result = await client.listMessages(pageToken, SWEEP_LIST_PAGE_SIZE, query);
      listed.push(...result.messages.map((m) => m.id));
      pageToken = result.nextPageToken;
      if (!pageToken) { listingComplete = true; break; }
    }
  } catch (err) {
    return recordFailure(err);
  }

  const known = await loadKnownIds(db, userId, listed);
  const fresh = [...new Set(listed)].filter((id) => !known.has(id));
  const batch = fresh.slice(0, fetchBudget);
  const leftover = fresh.length - batch.length;

  const built = await fetchAndBuildRows(db, client, userId, batch);
  const aborted = built.abortError !== undefined;
  const complete = listingComplete && leftover === 0 && !aborted;
  // Persist the window start the first time it is computed, so an unfinished
  // sweep keeps its lower bound even though lastSuccessfulRun keeps moving.
  const nextSweepAfter = complete ? new Date(attemptedAtMs - SWEEP_OVERLAP_MS).toISOString() : new Date(windowStartMs).toISOString();
  const lastReceiptAt = mergeLastReceipt(run.lastReceiptAt, built.newestReceiptMs);

  const counters = {
    sweepAfter: nextSweepAfter,
    lastRunScanned: built.scannedCount, lastRunCommitted: built.committedCount, lastRunQuarantined: built.quarantinedCount,
    lastRunSkipped: built.skips.length, lastRunFetchFailed: built.fetchFailedCount,
    ...(lastReceiptAt ? { lastReceiptAt } : {}),
  };
  const abort = aborted ? abortStatus(built) : null;
  const checkpoint: CheckpointValues = abort
    ? { ...counters, lastAttemptedRun: attemptedAt, ...abort }
    : { ...counters, lastAttemptedRun: attemptedAt, lastSuccessfulRun: attemptedAt, runStatus: "success", errorDetail: null, errorType: null };
  await commitChunk(db, userId, run.id, built, checkpoint, options);

  console.log(JSON.stringify({
    path: "sweep", query, listed: listed.length, alreadyKnown: listed.length - fresh.length, leftover, scanned: built.scannedCount,
    committed: built.committedCount, quarantined: built.quarantinedCount, authorizationCount: built.authorizations.length,
    skipped: built.skips.length, notFound: built.notFoundCount, fetchFailed: built.fetchFailedCount, complete,
  }));

  return {
    outcome: abort ? (abort.runStatus === "partial" ? "partial" : "failed") : "success",
    processed: built.committedCount + built.quarantinedCount + built.authorizations.length,
    scanned: built.scannedCount, committed: built.committedCount, quarantined: built.quarantinedCount,
    skipped: built.skips.length, fetchFailed: built.fetchFailedCount, complete,
    // Every getMessage call made: examined + gone (404) + the one that failed.
    fetchBudgetLeft: Math.max(0, fetchBudget - (built.scannedCount + built.notFoundCount + built.fetchFailedCount)),
    ...(built.authorizations.length ? { authorizationCount: built.authorizations.length } : {}),
  };
}
