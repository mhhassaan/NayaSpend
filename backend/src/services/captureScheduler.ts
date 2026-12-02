import { AppError, captureErrorDetail, captureErrorType, logError } from "../errors";
import type { SuggestionOptions } from "./llmSuggestionService";
import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns } from "../db/schema";
import { runBackfill, runCaptureSweep } from "../adapters/gmailAdapter";
import { safeGoogleDetail, type GmailClient } from "../adapters/gmailClient";
import { withCaptureLease } from "./captureLease";
import { runPostSweepCatchUp } from "./postSweepCatchUp";

export type QueueSender = {
  // Cloudflare's real Queue.send() resolves with a QueueSendResponse;
  // the fake queues used in tests resolve with undefined. Neither value
  // is used by the caller.
  send(message: unknown, options: { delaySeconds: number }): Promise<unknown>;
};

const MAX_RETRIES = 3; // 3 retries on top of the original attempt -- 4 total runs
const RETRY_DELAYS_SECONDS = [60, 300, 900]; // 1 min, 5 min, 15 min

/**
 * Hourly cron entrypoint. Runs the live sweep, then a backfill chunk while
 * backfill is unfinished (each gmailAdapter function updates capture_runs
 * itself). On a Gmail API failure (or a partial run), retries via a Cloudflare
 * Queue message with exponential backoff -- never an in-process sleep -- up to
 * 3 attempts; beyond that, the already-recorded state is left for the
 * Watchdog's own cron to find.
 *
 * Runs under the user's capture lease: if another run for this user (a manual
 * check or backfill, a queued retry) is in progress, this tick skips the user
 * instead of racing it on the same checkpoint. The next hourly tick covers it.
 */
export async function runCaptureScheduler(
  db: DrizzleD1Database,
  client: GmailClient,
  queue: QueueSender,
  userId: number,
  attempt = 1,
  suggestions?: SuggestionOptions
): Promise<void> {
  const leased = await withCaptureLease(db, userId, () => runLeased(db, client, queue, userId, attempt, suggestions));
  if (!leased.ran) console.log(JSON.stringify({ path: "scheduler", userId, skipped: "capture_already_running" }));
}

async function runLeased(
  db: DrizzleD1Database,
  client: GmailClient,
  queue: QueueSender,
  userId: number,
  attempt: number,
  suggestions: SuggestionOptions | undefined
): Promise<void> {
  const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));

  try {
    // Live capture first, every tick, whether or not backfill has finished.
    // Backfill (older mail) then runs only if the sweep ended cleanly, so its
    // status write can never hide a failed or partial sweep.
    const sweep = await runCaptureSweep(db, client, userId, suggestions);
    if (sweep.outcome === "success" && !run?.backfillCompletedAt) {
      await runBackfill(db, client, userId, suggestions);
    } else if (sweep.outcome === "success") {
      // Re-read of pending rows, then logo catch-up, on what the sweep left of the run's fetch budget; never on a run that also backfilled.
      await runPostSweepCatchUp(db, client, userId, sweep.fetchBudgetLeft, suggestions);
    }
  } catch (err) {
    logError("capture.scheduler", err, { userId });
    // runBackfill/runCaptureSweep already catch and record every Gmail API
    // failure internally (per Phase 2/Task 3) rather than throwing -- this
    // catch is for the genuinely unexpected case (e.g. a transient D1 error
    // or a bug in categorize/parse). Those
    // must still be recorded here: left unrecorded, run_status keeps its
    // previous value, so neither the retry below nor the Watchdog's own
    // staleness check would ever see this run as having failed.
    const [existing] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    if (existing) {
      await db
        .update(captureRuns)
        .set({
          lastAttemptedRun: new Date().toISOString(),
          runStatus: "api_call_failed",
          errorType: captureErrorType(err),
          errorDetail: captureErrorDetail(err),
        })
        .where(and(eq(captureRuns.id, existing.id), eq(captureRuns.userId, userId)));
    }
  }

  const [refreshed] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  if (refreshed?.runStatus !== "api_call_failed") {
    return; // succeeded -- nothing to retry
  }

  if (["auth_failure", "token_revoked", "client_misconfigured", "insufficient_permissions", "api_not_enabled"].includes(refreshed.errorType ?? "")) {
    // The credential itself is broken (expired/revoked refresh token, or
    // access-token refresh failed) -- retrying with the same broken
    // credential cannot succeed. Go straight to the Watchdog rather than
    // spending 3 retries finding that out.
    return;
  }

  if (attempt > MAX_RETRIES) {
    return; // Watchdog's own cron picks this up from here
  }

  try {
    await queue.send({ attempt: attempt + 1, userId }, { delaySeconds: RETRY_DELAYS_SECONDS[attempt - 1] });
  } catch {
    const error = new AppError("retry_enqueue_failed", 503, "Capture could not be queued for retry.", "The next hourly capture will try again.", "Capture retry queue send failed");
    logError("capture.retry", error, { userId });
    await db.update(captureRuns).set({ errorDetail: safeGoogleDetail(`Retry enqueue failed; the next hourly capture will try again. ${refreshed.errorDetail ?? "Capture failed"}`) }).where(eq(captureRuns.userId, userId));
  }
}
