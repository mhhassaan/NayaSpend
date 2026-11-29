/**
 * One place that turns a stored capture failure (runStatus, errorType,
 * errorDetail) into the words and the audience of an alert email.
 */

export type CaptureFailure = { runStatus: string; errorType: string | null; errorDetail: string | null };

export type CaptureCause = {
  /** The errorType shown to the owner after detail-based recognition (e.g. token_revoked for invalid_grant). */
  errorLabel: string;
  /** reconnect: the user can fix it. owner: only the app owner can. transient: should heal itself. */
  category: "reconnect" | "owner" | "transient";
  userCanFix: boolean;
  userSubject: string;
  userWhat: string;
  userFix: string;
  buttonLabel: string;
  ownerCause: string;
  ownerSteps: string;
};

const CONSENT_SCREEN_STEP = "If this repeats about every 7 days, the OAuth consent screen is in Testing mode, where Google expires refresh tokens after 7 days: publish it in Google Cloud Console > OAuth consent screen (Publish app); then the user reconnects.";
const RECONNECT_STEP = "The user reconnects Gmail from Capture Health.";

/** Google's refresh failure arrives either as invalid_grant or, on older stored rows, as a bare HTTP 400. */
function looksLikeRevokedAccess(detail: string | null): boolean {
  return !!detail && /invalid_grant|token refresh failed with status 400/i.test(detail);
}

/** The key the watchdog uses to decide "same problem" vs "something new". */
export function alertKeyFor(run: Pick<CaptureFailure, "runStatus" | "errorType">): string {
  return `${run.runStatus}:${run.errorType ?? ""}`;
}

export function describeCapture(run: CaptureFailure): CaptureCause {
  const detail = run.errorDetail ? run.errorDetail.trim() : "";
  const errorType = run.runStatus === "job_did_not_run" ? "job_did_not_run"
    : looksLikeRevokedAccess(run.errorDetail) && run.errorType !== "client_misconfigured" ? "token_revoked"
    : run.errorType ?? "unknown";

  switch (errorType) {
    case "token_revoked":
    case "auth_failure": {
      const grant = looksLikeRevokedAccess(run.errorDetail);
      return {
        errorLabel: errorType, category: "reconnect", userCanFix: true,
        userSubject: "Gmail access expired - reconnect to keep capturing",
        userWhat: "Google stopped accepting NayaSpend's access to your Gmail, so new purchase emails can't be read right now.",
        userFix: "Open Capture Health and choose Reconnect Gmail. It takes about a minute.",
        buttonLabel: "Reconnect Gmail",
        ownerCause: grant
          ? "Google rejected the saved Gmail login while refreshing the access token (invalid_grant / token refresh failed with status 400). The user revoked access, or the login expired."
          : "Google no longer accepts the saved Gmail login (auth failure). The user revoked access or the login expired.",
        ownerSteps: `${RECONNECT_STEP} ${CONSENT_SCREEN_STEP}`,
      };
    }
    case "insufficient_permissions":
      return {
        errorLabel: errorType, category: "reconnect", userCanFix: true,
        userSubject: "Gmail permission missing - reconnect to keep capturing",
        userWhat: "NayaSpend was not given permission to read your email, so it can't see your purchase emails.",
        userFix: "Open Capture Health, choose Reconnect Gmail and tick the permission to read email on Google's screen.",
        buttonLabel: "Reconnect Gmail",
        ownerCause: "Gmail rejected the call because the read-only scope was not granted.",
        ownerSteps: `${RECONNECT_STEP} They must tick the Gmail read permission on Google's consent screen.`,
      };
    case "client_misconfigured":
      return ownerOnly(errorType, "Google rejected NayaSpend's own OAuth client (invalid_client / unauthorized_client / scope or redirect mismatch). Reconnecting will not help.", "Check the GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET Worker secrets for this environment, the OAuth scope and the redirect URI (GMAIL_REDIRECT_URI) in Google Cloud Console.");
    case "api_not_enabled":
      return ownerOnly(errorType, "The Gmail API is not enabled in the Google Cloud project.", "Enable the Gmail API: Google Cloud Console > APIs & Services > Library > Gmail API > Enable.");
    case "job_did_not_run":
      return ownerOnly(errorType, "The scheduled capture job has not run recently, so nothing is being captured.", "Check the Worker's cron triggers in the Cloudflare dashboard and run wrangler tail to watch the next hourly run. Run a backfill afterwards to catch up.");
    case "rate_limit":
      return transient(errorType, "Gmail is asking NayaSpend to slow down, so capture is running late.", "Google rate-limited the requests.", "Usually self-heals. If it persists, check request volume in Google Cloud Console > APIs & Services > Quotas.");
    case "google_unavailable":
    case "network_timeout":
      return transient(errorType, "Google is not responding right now, so capture is running late.", "Google's servers (or the network path to them) are not answering.", "Usually self-heals. Check status.cloud.google.com if it persists.");
    case "quota_exceeded":
      return transient(errorType, "Google's daily Gmail limit for NayaSpend was reached, so capture is paused until it resets.", "The daily Gmail API quota is used up.", "It resets by itself. If it keeps happening, review quotas in Google Cloud Console > APIs & Services > Quotas.");
    case "message_fetch_failed":
      return transient(errorType, "One of your emails could not be read, so capture is running late.", "A single message fetch failed.", "Run a backfill from Capture Health to re-check; look at wrangler tail if it repeats.");
    case "history_expired":
      return transient(errorType, "NayaSpend lost its place in your inbox and is catching up.", "The Gmail history cursor expired.", "Self-heals via the next backfill; nothing to do unless it repeats.");
    default:
      return transient(errorType, "Gmail capture could not finish its last runs.", detail ? "An unclassified failure; see the Google detail below." : "An unclassified failure with no detail recorded.", "Run a backfill from Capture Health and check wrangler tail for the detail.");
  }
}

function ownerOnly(errorLabel: string, ownerCause: string, ownerSteps: string): CaptureCause {
  return {
    errorLabel, category: "owner", userCanFix: false,
    userSubject: "Gmail capture is paused on our side",
    userWhat: "Capture is paused because of a problem on NayaSpend's side. There is nothing you need to do.",
    userFix: "Nothing to do. The NayaSpend owner has been told and will fix it.",
    buttonLabel: "Open Capture Health",
    ownerCause, ownerSteps,
  };
}

function transient(errorLabel: string, userWhat: string, ownerCause: string, ownerSteps: string): CaptureCause {
  return {
    errorLabel, category: "transient", userCanFix: false,
    userSubject: "Gmail capture is delayed",
    userWhat,
    userFix: "Nothing to do. NayaSpend keeps retrying and will catch up by itself.",
    buttonLabel: "Open Capture Health",
    ownerCause, ownerSteps,
  };
}
