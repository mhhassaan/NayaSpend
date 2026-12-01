/**
 * Decides whether a stored capture failure still describes the current Gmail
 * connection. Reconnecting replaces the tokens but leaves the capture_runs row
 * untouched, so an auth error recorded before the reconnect is history, not the
 * present state.
 */

type RunLike = {
  runStatus: string;
  errorType: string | null;
  errorDetail: string | null;
  lastAttemptedRun: string | null;
};

/** Google's refresh failure arrives either as invalid_grant or, on older stored rows, as a bare HTTP 400 (same rule as captureAlert.ts). */
const REVOKED_DETAIL = /invalid_grant|token refresh failed with status 400/i;

/** True for errors the user fixes by reconnecting Gmail. */
export function isReconnectError(run: Pick<RunLike, "runStatus" | "errorType" | "errorDetail">): boolean {
  if (run.runStatus !== "api_call_failed" && run.runStatus !== "partial") return false;
  if (run.errorType === "token_revoked" || run.errorType === "auth_failure" || run.errorType === "insufficient_permissions") return true;
  return run.errorType !== "client_misconfigured" && !!run.errorDetail && REVOKED_DETAIL.test(run.errorDetail);
}

function before(iso: string | null, thresholdIso: string | null | undefined): boolean {
  if (!thresholdIso) return false;
  const threshold = Date.parse(thresholdIso);
  if (Number.isNaN(threshold)) return false;
  if (!iso) return true;
  const at = Date.parse(iso);
  return Number.isNaN(at) || at < threshold;
}

/** A reconnect-type error recorded before the Gmail login was last (re)connected. */
export function isStaleAuthError(run: RunLike | undefined, connectedAt: string | null | undefined): boolean {
  return !!run && isReconnectError(run) && before(run.lastAttemptedRun, connectedAt);
}

/** True while nothing has checked Gmail since it was connected (includes a stale error). */
export function isAwaitingFirstCheck(run: RunLike | undefined, connectedAt: string | null | undefined): boolean {
  if (!connectedAt) return false;
  if (!run) return true;
  return isStaleAuthError(run, connectedAt) || before(run.lastAttemptedRun, connectedAt);
}
