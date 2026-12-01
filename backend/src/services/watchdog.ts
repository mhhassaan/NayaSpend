import { isNotificationEnabled } from "./notificationPreferences";
import { logError, AppError } from "../errors";
import { safeGoogleDetail } from "../adapters/gmailClient";
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns, gmailCredentials, users } from "../db/schema";
import { sendTemplate } from "./notificationEngine";
import { alertKeyFor, describeCapture } from "./captureAlert";
import { isStaleAuthError } from "./captureState";
import { checkCaptureDrift } from "./captureDrift";
import { agoText, formatWhen, maskEmail } from "../emails/format";
import { appUrl, envLabel } from "../emails/context";
import type { ConfigEnv } from "../config";

const MISSED_RUN_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 consecutive hourly runs
/** A problem that is still the same is re-announced at most this often. */
const REALERT_AFTER_MS = 24 * 60 * 60 * 1000;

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

type RunRow = typeof captureRuns.$inferSelect;
type WatchdogEnv = Partial<ConfigEnv>;
type Person = { email: string; displayName: string } | undefined;

async function loadPerson(db: DrizzleD1Database, userId: number): Promise<Person> {
  const [row] = await db.select({ email: users.email, displayName: users.displayName }).from(users).where(eq(users.id, userId));
  return row;
}

const firstName = (displayName: string | undefined) => displayName?.trim().split(/\s+/)[0] || "there";

/** Runs one email send; a failure is logged and reported as false so one bad send never blocks the others. */
async function attempt(scope: string, userId: number, send: () => Promise<unknown>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (err) {
    logError(scope, err, { userId });
    return false;
  }
}

/**
 * Emails the user (when they can act on it and allow capture emails) and always
 * the owner, then records the alert key and time so the same problem is not
 * repeated every hour. State is only recorded if at least one email went out;
 * otherwise the next hourly run tries again.
 */
async function alertCaptureProblem(
  db: DrizzleD1Database, env: WatchdogEnv, userId: number, run: RunRow | undefined,
  failure: { runStatus: string; errorType: string | null; errorDetail: string | null }, now: number
): Promise<boolean> {
  const key = alertKeyFor(failure);
  const lastAlertedAt = run?.lastAlertedAt ? Date.parse(run.lastAlertedAt) : NaN;
  const due = run?.lastAlertKey !== key || Number.isNaN(lastAlertedAt) || now - lastAlertedAt >= REALERT_AFTER_MS;
  if (!due) return false;

  const cause = describeCapture(failure);
  const person = await loadPerson(db, userId);
  const lastSuccessfulMs = run?.lastSuccessfulRun ? Date.parse(run.lastSuccessfulRun) : NaN;
  const persistedLong = Number.isNaN(lastSuccessfulMs) || now - lastSuccessfulMs >= REALERT_AFTER_MS;
  const userShouldBeTold = cause.category === "reconnect" || (cause.category === "transient" && persistedLong);
  const prefersEmail = await isNotificationEnabled(db, userId, "captureProblems");

  const base = appUrl(env);
  let userNotified = "No - the user can't fix this one";
  let sent = false;
  if (!person) {
    userNotified = "No - the account has no email on file";
  } else if (!userShouldBeTold) {
    userNotified = cause.category === "owner" ? "No - this is an app-side problem the user can't fix" : "No - it looks temporary; the user is only told if it lasts 24 hours or more";
  } else if (!prefersEmail) {
    userNotified = "No - the user turned off capture problem emails";
  } else {
    const ok = await attempt("watchdog.email.user", userId, () => sendTemplate(env, {
      to: person.email, template: "capture-problem-user", subject: cause.userSubject,
      variables: {
        DISPLAY_NAME: firstName(person.displayName), WHAT_HAPPENED: cause.userWhat, FIX_TEXT: cause.userFix,
        BUTTON_LABEL: cause.buttonLabel, LAST_WORKED: run?.lastSuccessfulRun ? `${formatWhen(run.lastSuccessfulRun)} (${agoText(run.lastSuccessfulRun, now)})` : "not yet", APP_URL: base,
      },
    }));
    userNotified = ok ? `Yes - emailed ${maskEmail(person.email)}` : "No - sending to the user failed";
    sent ||= ok;
  }

  if (env.NOTIFICATION_EMAIL?.trim()) {
    const ownerEmail = env.NOTIFICATION_EMAIL.trim();
    const ok = await attempt("watchdog.email.owner", userId, () => sendTemplate(env, {
      to: ownerEmail, template: "capture-problem-owner",
      subject: `[${envLabel(env)}] Gmail capture: ${cause.errorLabel} for user ${userId}`,
      variables: {
        ENV: envLabel(env), USER_ID: userId, USER_EMAIL_MASKED: person ? maskEmail(person.email) : "unknown",
        ERROR_TYPE: cause.errorLabel, RUN_STATUS: failure.runStatus, CAUSE: cause.ownerCause,
        ERROR_DETAIL: failure.errorDetail ? safeGoogleDetail(failure.errorDetail) : "none recorded",
        LAST_ATTEMPTED: formatWhen(run?.lastAttemptedRun), LAST_SUCCESSFUL: formatWhen(run?.lastSuccessfulRun),
        LAST_SUCCESSFUL_AGO: agoText(run?.lastSuccessfulRun, now), USER_NOTIFIED: userNotified,
        FIX_STEPS: cause.ownerSteps, APP_URL: base,
      },
    }));
    sent ||= ok;
  } else {
    logError("watchdog.email.owner", new AppError("config_missing", 500, "NOTIFICATION_EMAIL is not set", undefined, "NOTIFICATION_EMAIL is not set; the owner capture alert was skipped"), { userId });
  }

  if (sent && run) {
    await db.update(captureRuns).set({ lastAlertKey: key, lastAlertedAt: new Date(now).toISOString() }).where(eq(captureRuns.id, run.id));
  }
  return sent;
}

/** Sent once when capture works again after an alert; clears the alert memory. */
async function sendRecovery(db: DrizzleD1Database, env: WatchdogEnv, userId: number, run: RunRow): Promise<void> {
  const [runStatus, errorType] = (run.lastAlertKey ?? ":").split(":");
  const cause = describeCapture({ runStatus, errorType: errorType || null, errorDetail: null });
  const person = await loadPerson(db, userId);
  const base = appUrl(env);
  let sent = false;
  let userNotified = "No";

  // The user only hears "it's fixed" for problems they were asked to fix.
  if (person && cause.userCanFix && (await isNotificationEnabled(db, userId, "captureProblems"))) {
    const ok = await attempt("watchdog.recovered.user", userId, () => sendTemplate(env, {
      to: person.email, template: "capture-recovered-user", subject: "Gmail capture is working again",
      variables: { DISPLAY_NAME: firstName(person.displayName), APP_URL: base },
    }));
    userNotified = ok ? `Yes - emailed ${maskEmail(person.email)}` : "No - sending to the user failed";
    sent ||= ok;
  }

  const ownerEmail = env.NOTIFICATION_EMAIL?.trim();
  if (ownerEmail) {
    const ok = await attempt("watchdog.recovered.owner", userId, () => sendTemplate(env, {
      to: ownerEmail, template: "capture-recovered-owner",
      subject: `[${envLabel(env)}] Gmail capture recovered for user ${userId}`,
      variables: {
        ENV: envLabel(env), USER_ID: userId, USER_EMAIL_MASKED: person ? maskEmail(person.email) : "unknown",
        PREVIOUS_PROBLEM: cause.errorLabel, LAST_ALERTED_AT: formatWhen(run.lastAlertedAt), USER_NOTIFIED: userNotified, APP_URL: base,
      },
    }));
    sent ||= ok;
  } else {
    sent = true; // nobody to tell; don't retry forever
  }

  // If every send failed, keep the memory so the next hourly run tries again.
  if (sent || (!person && !ownerEmail)) {
    await db.update(captureRuns).set({ lastAlertKey: null, lastAlertedAt: null }).where(eq(captureRuns.id, run.id));
  }
}

/**
 * Watches the capture mechanism's own health (did the scheduled job run,
 * did its Gmail API call succeed) -- never whether any matching email was
 * found. A successful run with zero new messages is healthy.
 *
 * Emails: the owner always gets every problem with full technical detail; the
 * user gets their own email only for problems they can act on (and only if they
 * allow capture emails). A problem is announced when its key (runStatus:errorType)
 * changes and then at most once per 24 hours; recovery is announced once.
 */
export async function checkCaptureHealth(
  db: DrizzleD1Database,
  env: WatchdogEnv,
  userId: number
): Promise<{ escalated: boolean; notified?: boolean }> {
  const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  const [credentials] = await db.select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId));

  // Nothing connected yet -- there is no job that should be running, so
  // silence is healthy, not an error.
  if (!credentials) {
    return { escalated: false };
  }

  const now = Date.now();
  const lastAttemptedRaw = run?.lastAttemptedRun ? new Date(run.lastAttemptedRun).getTime() : null;
  // Reconnecting restarts the clock: capture is not "overdue" until the normal
  // threshold has passed since Gmail was (re)connected.
  const connectedMs = credentials.connectedAt ? Date.parse(credentials.connectedAt) : NaN;
  const lastAttempted = Number.isNaN(connectedMs) ? lastAttemptedRaw : Math.max(lastAttemptedRaw ?? connectedMs, connectedMs);
  const attemptsAreStale = lastAttempted === null || now - lastAttempted >= MISSED_RUN_THRESHOLD_MS;

  // An auth error from before the latest reconnect describes the old login:
  // never alert on it. If nothing has run for the threshold since reconnecting,
  // that is the ordinary "job did not run" case below.
  const staleAuthError = isStaleAuthError(run, credentials.connectedAt);

  if (staleAuthError && !attemptsAreStale) {
    return { escalated: false };
  }

  if (!run || run.runStatus === "success" || staleAuthError) {
    // A connected account means capture should be attempting a run every
    // hour, success or failure -- lastAttemptedRun is updated on every
    // single path through runBackfill/runOngoingPoll/the scheduler's own
    // failure handling. A frozen "success" looks healthy by status alone,
    // so this is the only way to tell the cron has actually stopped
    // firing entirely rather than just not finding anything new.
    if (attemptsAreStale) {
      logError("capture.watchdog", new AppError("job_did_not_run", 503, "The Gmail sync job has not run recently.", undefined, "Capture is overdue; owner should check the scheduled Worker"), { userId });
      const values = { userId, runStatus: "job_did_not_run" as const, errorType: null, errorDetail: "Capture is overdue; owner should check the scheduled Worker" };
      let current: RunRow | undefined = run;
      if (run) await db.update(captureRuns).set(values).where(eq(captureRuns.id, run.id));
      else [current] = await db.insert(captureRuns).values(values).returning();
      const notified = await alertCaptureProblem(db, env, userId, current, { runStatus: values.runStatus, errorType: null, errorDetail: values.errorDetail }, now);
      return { escalated: true, notified };
    }
    if (run?.lastAlertKey) await sendRecovery(db, env, userId, run);
    // Capture is running; now check the mail itself (owner-only, never throws).
    if (run) await checkCaptureDrift(db, env, userId, now);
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
  const notified = await alertCaptureProblem(db, env, userId, run, { runStatus: run.runStatus, errorType: run.errorType, errorDetail: run.errorDetail }, now);

  return { escalated: true, notified };
}
