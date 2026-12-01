import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { GmailApiError, safeGoogleDetail, type GmailErrorType } from "./adapters/gmailClient";

export class AppError extends Error {
  constructor(
    public code: string,
    public status: number,
    public userMessage: string,
    public hint?: string,
    public detail?: string,
  ) {
    super(detail ?? userMessage);
    this.name = "AppError";
  }
}

export const INTERNAL_MESSAGE = "Something broke on our side. We logged it \u2014 try again in a minute.";

export function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof GmailApiError) return new AppError(err.errorType, 500, gmailUserMessage(err), undefined, err.detail);
  // Drizzle wraps the SQLite error as cause. Do not expose SQL or bound values.
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  if (err instanceof Error && /(?:UNIQUE|FOREIGN KEY|CHECK|NOT NULL) constraint failed/i.test(`${err.message} ${cause}`)) {
    return new AppError("conflict", 500, "This change conflicts with an existing record.", "Reload the list and check for an existing entry before trying again.", "Database constraint violation");
  }
  const diagnostic = err instanceof Error ? `${err.message} ${cause}` : "";
  const detail = /no such (?:table|column)/i.test(diagnostic) ? "Database schema mismatch; check that migrations were applied" : /database is locked|SQLITE_BUSY/i.test(diagnostic) ? "Database was busy; retry the request" : /D1_ERROR|SQLITE_ERROR/i.test(diagnostic) ? "D1 database operation failed; check database availability and migrations" : "Unexpected server or database failure";
  return new AppError("internal_error", 500, INTERNAL_MESSAGE, undefined, detail);
}

function gmailUserMessage(err: GmailApiError): string {
  switch (err.errorType) {
    case "token_revoked": case "auth_failure": return "Gmail access has expired or was revoked. Reconnect Gmail to resume capturing.";
    case "client_misconfigured": return "NayaSpend's connection to Google is misconfigured on our side. Reconnecting will not fix this \u2014 the app owner needs to update the Google credentials.";
    case "rate_limit": return "Gmail asked us to slow down. Retrying automatically.";
    case "network_timeout": case "google_unavailable": return "Google is not responding. We'll retry automatically; nothing for you to do.";
    case "history_expired": return "We lost our place in your inbox and are catching up from the last backfill.";
    case "insufficient_permissions": return "Gmail read access was not granted. Reconnect Gmail and select the permission to read email.";
    case "api_not_enabled": return "The Gmail API is not enabled on our side. The app owner needs to enable it in the Google Cloud project.";
    case "quota_exceeded": return "Google's daily Gmail quota has been reached. Capture will retry automatically after the quota resets.";
    case "message_fetch_failed": return "An email could not be fetched. Run backfill to check again.";
    case "unknown": return "Google could not complete the request. Try again; contact the app owner if it continues.";
  }
}

/** ctx is an allowlist, never spread arbitrary request/error objects into logs. */
export function logError(scope: string, err: unknown, ctx?: { userId?: number; requestId?: string }) {
  const error = normalizeError(err);
  const log = !(err instanceof GmailApiError) && error.status < 500 ? console.warn : console.error;
  log({ scope, code: error.code, errorType: err instanceof GmailApiError ? err.errorType : undefined,
    status: err instanceof GmailApiError ? err.status : error.status,
    userId: ctx?.userId, requestId: ctx?.requestId,
    detail: safeGoogleDetail(error.detail ?? error.code) });
}

export function captureErrorType(err: unknown): GmailErrorType {
  return err instanceof GmailApiError ? err.errorType : err instanceof AppError && err.code === "config_missing" ? "client_misconfigured" : "unknown";
}

export function captureErrorDetail(err: unknown): string {
  if (err instanceof AppError && err.code === "config_missing") return "Capture is not configured on the server. The app owner needs to check Worker secrets.";
  return safeGoogleDetail(err instanceof GmailApiError ? err.detail : normalizeError(err).detail ?? "Capture failed; check server logs");
}

export function respondError(c: Context, err: unknown): Response {
  const error = normalizeError(err);
  const user = c.get("user") as { id?: number } | undefined;
  logError("http.request", err, { userId: user?.id, requestId: c.req.header("cf-ray") });
  return c.json({ error: { code: error.code, message: error.userMessage, ...(error.hint ? { hint: error.hint } : {}) } }, error.status as ContentfulStatusCode);
}

export function requestErrorHandler(err: Error, c: Context): Response {
  return respondError(c, err);
}

/** Legacy validation responses retain their text contract; new errors use JSON. */
export function legacyError(c: Context, message: string, status: ContentfulStatusCode, code?: string, hint = "Check the fields and try again."): Response {
  const resolvedCode = code ?? (/Request body must be (?:a )?valid JSON/.test(message) ? "invalid_json" : status === 404 ? "not_found" : status === 409 ? "conflict" : "validation_failed");
  const text = message === "not found" ? "This record could not be found. Reload the list and try again." : message;
  c.header("X-Error-Code", resolvedCode);
  c.header("X-Error-Hint", status === 404 ? "Reload the list and try again." : hint);
  const user = c.get("user") as { id?: number } | undefined;
  logError("http.validation", new AppError(resolvedCode, status, text), { userId: user?.id, requestId: c.req.header("cf-ray") });
  return c.text(text, status);
}

export function requireObject<T>(value: T): T {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new SyntaxError("Expected a JSON object");
  return value;
}

export function configMissing(variable: string, detail = `Missing required secret: ${variable}`): AppError {
  return new AppError("config_missing", 500, "This feature isn't configured on the server yet", "The app owner needs to check the server configuration.", detail);
}

export function logOAuthRedirect(scope: string, path: string, userId?: number): void {
  const code = path.match(/[?&]error=([a-z_]+)/)?.[1];
  if (code) logError(scope, new AppError(code, 302, "Google sign-in did not complete.", undefined, `OAuth callback rejected: ${code}`), { userId });
}
