import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns } from "../db/schema";

/**
 * Forget where capture was in the user's mailbox, so the next run reads it from scratch:
 * the sweep window falls back to its first-run window, backfill starts again from page one,
 * and the last-receipt time, counters and alert memory (which describe the old mailbox) are cleared.
 *
 * Used when the connected Gmail address changes and on disconnect. Message ids are per mailbox,
 * so a cursor from one mailbox means nothing in another. Already-captured transactions, card
 * authorizations and skip records are NOT touched, and the capture lease is left alone (it
 * belongs to a run that may be in flight). Everything captured again is absorbed by the
 * per-user unique keys, so a re-read never duplicates a row.
 */
export function resetCaptureStateStatement(db: DrizzleD1Database, userId: number) {
  return db.update(captureRuns).set({
    runStatus: "job_did_not_run",
    lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null, errorDetail: null,
    backfillPageToken: null, backfillCompletedAt: null, pollingHistoryId: null,
    sweepAfter: null, lastReceiptAt: null,
    lastRunScanned: null, lastRunCommitted: null, lastRunQuarantined: null, lastRunSkipped: null, lastRunFetchFailed: null,
    lastAlertKey: null, lastAlertedAt: null, driftAlerts: null,
  }).where(eq(captureRuns.userId, userId));
}

export async function resetCaptureState(db: DrizzleD1Database, userId: number): Promise<void> {
  await resetCaptureStateStatement(db, userId);
}
