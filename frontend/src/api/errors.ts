export type ErrorDescription = { title: string; message: string; hint?: string; retryable: boolean };
const INTERNAL_MESSAGE = "Something broke on our side. We logged it \u2014 try again in a minute.";
const NETWORK_MESSAGE = "Can't reach NayaSpend. Check your internet connection and try again.";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 0, public hint?: string) {
    super(message);
    this.name = "ApiError";
  }

  static async fromResponse(response: Response): Promise<ApiError> {
    const text = await response.text();
    let error: { code?: unknown; message?: unknown; hint?: unknown } | undefined;
    try { error = (JSON.parse(text) as { error?: typeof error })?.error; }
    catch { /* Older endpoints intentionally return plain text. */ }
    if (error && typeof error.code === "string" && typeof error.message === "string") {
      return new ApiError(error.code, error.message, response.status, typeof error.hint === "string" ? error.hint : undefined);
    }
    // Do not display HTML proxy pages, raw status codes, SQL or stacks.
    const safeText = text && text.length <= 500 && !/[<>]|\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM)\b|\bat \S+\s*\(/i.test(text) ? text : "";
    return new ApiError(response.headers.get("X-Error-Code") ?? "legacy_error", safeText, response.status, response.headers.get("X-Error-Hint") ?? undefined);
  }
}

export function describeError(err: unknown, fallbackAction: string): ErrorDescription {
  if ((err instanceof DOMException && ["AbortError", "TimeoutError"].includes(err.name)) || (err instanceof Error && ["AbortError", "TimeoutError"].includes(err.name))) {
    return { title: "Request timed out", message: "NayaSpend took too long to respond. Try again in a moment.", retryable: true };
  }
  if (err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false && !(err instanceof ApiError))) {
    return { title: "Connection unavailable", message: NETWORK_MESSAGE, retryable: true };
  }
  if (err instanceof ApiError) {
    if (err.status === 408 || err.status === 504) return { title: "Request timed out", message: "NayaSpend took too long to respond. Try again in a moment.", retryable: true };
    if (err.status === 401) return { title: "Sign in again", message: err.code === "unauthenticated" ? "You're signed out. Sign in again." : "Your session expired. Sign in again.", hint: "Sign in with Google to continue.", retryable: false };
    if (err.status === 429) return { title: "Please wait a moment", message: "Too many requests \u2014 wait a moment", hint: "Try again shortly.", retryable: true };
    if (err.status >= 500 && ["legacy_error", "internal_error"].includes(err.code)) return { title: "Server problem", message: INTERNAL_MESSAGE, retryable: true };
    if (["token_revoked", "client_misconfigured", "insufficient_permissions", "api_not_enabled", "config_missing", "suggestions_disabled", "conflict", "duplicate_budget"].includes(err.code)) return { title: "Action needed", message: err.message, hint: err.hint, retryable: false };
    if (["network_timeout", "google_unavailable", "rate_limit", "quota_exceeded", "suggestions_request_failed", "suggestions_bad_response", "notification_failed"].includes(err.code)) return { title: "Could not finish", message: err.message, hint: err.hint, retryable: true };
    if (err.message) return { title: err.status === 404 ? "Record unavailable" : "Could not finish", message: err.message, hint: err.hint ?? fallbackAction, retryable: err.status === 0 || err.status >= 500 || err.status === 408 };
  }
  return { title: "Could not finish", message: "This action could not be completed.", hint: fallbackAction, retryable: true };
}

export function errorText(err: unknown, fallbackAction = "Try again. If it continues, contact the app owner."): string {
  const { message, hint } = describeError(err, fallbackAction);
  return hint && !message.includes(hint) ? `${message} ${hint}` : message;
}

/** Declining Google's Gmail screen is a normal answer, not a sign-in problem (OAUTH_MESSAGES.access_denied is the sign-in wording). */
export const GMAIL_DECLINED_MESSAGE = "No problem — NayaSpend can't read anything until you say yes. Connect Gmail again whenever you like.";

export const OAUTH_MESSAGES: Record<string, string> = {
  invalid_state: "This sign-in attempt expired or could not be verified. Start again with Google.",
  missing_code: "Google did not return permission to continue. Start again with Google.",
  access_denied: "You declined access. Choose Sign in with Google when you are ready to continue.",
  exchange_failed: "Google could not finish the sign-in. Try again; contact the app owner if it continues.",
  google_unavailable: "Google is not responding. Wait a minute, then try again.",
  network_timeout: "Google could not be reached. Wait a minute, then try again.",
  client_misconfigured: "NayaSpend's connection to Google is misconfigured on our side. Reconnecting will not fix this \u2014 the app owner needs to update the Google credentials.",
  token_revoked: "Google rejected this login. Start again with Google.",
  missing_access_token: "Google did not return a usable login. Try connecting again.",
  invalid_expiry: "Google returned an unusable login expiry. Try connecting again.",
  missing_refresh_token: "Google did not grant ongoing Gmail access. Remove NayaSpend at myaccount.google.com/permissions, then reconnect Gmail and grant read access.",
  not_authenticated: "Your session expired. Sign in again, then connect Gmail.",
  session_expired: "Your session expired. Sign in again.",
  userinfo_failed: "Google could not return your account details. Try signing in again.",
  invalid_userinfo: "Google returned incomplete account details. Try signing in again.",
  oauth_failed: "Google sign-in could not finish. Check your connection and try again.",
  login_failed: "We could not save your sign-in on our side. Try again in a minute.",
};
