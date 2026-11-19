import { isNotificationEnabled } from "./notificationPreferences";
import { logError, AppError } from "../errors";
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns, gmailCredentials } from "../db/schema";
import { sendNotification } from "./notificationEngine";
import type { ConfigEnv } from "../config";

const MISSED_RUN_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 consecutive hourly runs

export function reasonFor(run: { runStatus: string; errorType: string | null }): string {
  if (run.runStatus === "job_did_not_run") {
    return "The Gmail sync job didn't run. The app owner needs to check the scheduled Worker; run a backfill to catch up.";
  }
  switch (run.errorType) {
    case "token_revoked":
    case "auth_failure":
      return "Gmail access expired — reconnect your account.";
    case "rate_limit":
      return "Gmail is rate-limiting requests. Capture will retry automatically; nothing for you to do.";
    case "google_unavailable":
    case "network_timeout":
      return "Google is not responding. Capture will retry automatically; nothing for you to do.";
    case "client_misconfigured": return "NayaSpend's Google connection is misconfigured. Reconnecting will not help; the app owner must check GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET in Worker secrets.";
    case "insufficient_permissions": return "Gmail read access was not granted. Reconnect Gmail and select permission to read email.";
    case "api_not_enabled": return "The app owner needs to enable Gmail API in the Google Cloud project.";
    case "quota_exceeded": return "Google's Gmail quota was reached. Capture will retry automatically after it resets.";
    case "message_fetch_failed": return "An email could not be fetched. Retry the backfill to check again.";
    case "history_expired": return "We lost our place in your inbox and are catching up from the last backfill.";
    case "unknown": case null: default:
      return "Gmail capture could not finish. Try a backfill; contact the app owner if this continues.";
  }
}

/**
 * Watches the capture mechanism's own health (did the scheduled job run,
 * did its Gmail API call succeed) -- never whether any matching email was
 * found. A successful run with zero new messages is healthy.
 */
export async function checkCaptureHealth(
  db: DrizzleD1Database,
  env: Partial<ConfigEnv>,
  userId: number
): Promise<{ escalated: boolean }> {
  if (!(await isNotificationEnabled(db, userId, "captureProblems"))) return { escalated: false };
  const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  const [credentials] = await db.select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId));

  // Nothing connected yet -- there is no job that should be running, so
  // silence is healthy, not an error.
  if (!credentials) {
    return { escalated: false };
  }

  const now = Date.now();
  const lastAttempted = run?.lastAttemptedRun ? new Date(run.lastAttemptedRun).getTime() : null;
  const attemptsAreStale = lastAttempted === null || now - lastAttempted >= MISSED_RUN_THRESHOLD_MS;

  if (!run || run.runStatus === "success") {
    // A connected account means capture should be attempting a run every
    // hour, success or failure -- lastAttemptedRun is updated on every
    // single path through runBackfill/runOngoingPoll/the scheduler's own
    // failure handling. A frozen "success" looks healthy by status alone,
    // so this is the only way to tell the cron has actually stopped
    // firing entirely rather than just not finding anything new.
    if (attemptsAreStale) {
      logError("capture.watchdog", new AppError("job_did_not_run", 503, "The Gmail sync job has not run recently.", undefined, "Capture is overdue; owner should check the scheduled Worker"), { userId });
      const values = { userId, runStatus: "job_did_not_run" as const, errorDetail: "Capture is overdue; owner should check the scheduled Worker" };
      if (run) await db.update(captureRuns).set(values).where(eq(captureRuns.id, run.id));
      else await db.insert(captureRuns).values(values);
      await sendNotification(env, {
        subject: "NayaSpend: Gmail capture issue",
        body: "The Gmail sync job hasn't run recently.",
      });
      return { escalated: true };
    }
    return { escalated: false };
  }

  const lastSuccessful = run.lastSuccessfulRun ? new Date(run.lastSuccessfulRun).getTime() : null;
  const missedTwoConsecutiveRuns =
    lastSuccessful === null || now - lastSuccessful >= MISSED_RUN_THRESHOLD_MS;

  if (!missedTwoConsecutiveRuns) {
    // Only one run has failed so far -- within the 2-consecutive-miss
    // window, not yet an escalation.
    return { escalated: false };
  }

  logError("capture.watchdog", new AppError(run.errorType ?? "job_did_not_run", 503, reasonFor(run), undefined, run.errorDetail ?? "Capture failed; see capture logs"), { userId });
  await sendNotification(env, {
    subject: "NayaSpend: Gmail capture issue",
    body: reasonFor(run),
  });

  return { escalated: true };
}
