// Sender/subject scope shared by backfill and expired-history recovery.
export const NAYAPAY_QUERY = 'from:nayapay.com (subject:"You spent" OR subject:"You sent" OR subject:"You got" OR subject:"You subscribed" OR subject:"You topped up" OR subject:"You recharged" OR subject:"reversed" OR subject:"Card Authorization")';

export type GmailErrorType =
  | "token_revoked"
  | "client_misconfigured"
  | "google_unavailable"
  | "insufficient_permissions"
  | "api_not_enabled"
  | "quota_exceeded"
  | "message_fetch_failed"
  | "auth_failure"
  | "rate_limit"
  | "network_timeout"
  | "history_expired"
  | "unknown";

export class GmailApiError extends Error {
  readonly status: number;
  readonly errorType: GmailErrorType;
  readonly detail: string;
  readonly code: string;

  constructor(status: number, errorType: GmailErrorType, message: string, detail?: string) {
    super(message);
    this.name = "GmailApiError";
    this.status = status;
    this.errorType = errorType;
    this.code = errorType;
    this.detail = safeGoogleDetail(detail ?? `HTTP ${status}`);
  }
}

/** Only selected Google reason fields are retained, never response bodies. */
export function safeGoogleDetail(value: string): string {
  return value.replace(/(?:Bearer\s+)[^\s,;]+/gi, "[redacted]")
    .replace(/(?:access_token|refresh_token|client_secret|cookie|authorization)[\s"']*[:=][\s"']*[^\s,;"']+/gi, "[redacted]")
    .replace(/\b(?:ya29\.[\w.-]+|1\/\/[\w.-]+|GOCSPX-[\w-]+)\b/g, "[redacted]")
    .replace(/[\r\n\t]/g, " ").slice(0, 300);
}

async function readGoogleReason(response: Response): Promise<{ code: string; description: string }> {
  try {
    const body = await response.json() as { error?: unknown; error_description?: unknown };
    if (!body || typeof body !== "object") return { code: "", description: "" };
    if (typeof body.error === "string") return {
      code: body.error,
      description: typeof body.error_description === "string" ? body.error_description : "",
    };
    const error = body.error as { errors?: { reason?: unknown }[]; status?: unknown } | undefined;
    const reason = error?.errors?.[0]?.reason ?? error?.status;
    return { code: typeof reason === "string" ? reason : "", description: "" };
  } catch {
    // Empty/HTML error bodies are common during upstream outages. Keep status only.
    return { code: "", description: "" };
  }
}

export async function googleResponseError(response: Response, tokenEndpoint = false, secrets: readonly string[] = []): Promise<GmailApiError> {
  const raw = await readGoogleReason(response);
  const redact = (value: string) => secrets.filter(Boolean).reduce((text, secret) => text.split(secret).join("[redacted]"), value);
  const code = safeGoogleDetail(redact(raw.code));
  const description = safeGoogleDetail(redact(raw.description));
  const detail = safeGoogleDetail(code ? `${code}${description ? `: ${description}` : ""}` : `HTTP ${response.status}`);
  let type: GmailErrorType = "unknown";
  let message = `Google could not complete the request (${detail}). Try again; contact the app owner if it continues.`;
  if (response.status === 429) {
    type = "rate_limit"; message = "Gmail asked us to slow down. Retrying automatically.";
  } else if (response.status >= 500 || code === "temporarily_unavailable" || code === "server_error") {
    type = "google_unavailable"; message = "Google is not responding on its side. We'll retry automatically; nothing for you to do.";
  } else if (tokenEndpoint && code === "invalid_grant") {
    type = "token_revoked";
    message = `Google rejected the saved Gmail login (${detail}). The login was revoked or expired; the user needs to reconnect Gmail.`;
  } else if (tokenEndpoint && /^(invalid_client|unauthorized_client|invalid_scope|redirect_uri_mismatch|invalid_redirect_uri)$/.test(code)) {
    type = "client_misconfigured";
    message = `The app's Google client ID/secret is wrong or was rotated (${detail}). Reconnecting will not help; the owner must check Worker secrets GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET and the Google scope and redirect URI settings.`;
  } else if (code === "insufficientPermissions" || code === "ACCESS_TOKEN_SCOPE_INSUFFICIENT") {
    type = "insufficient_permissions"; message = "Gmail read access was not granted. Reconnect Gmail and select the permission to read email.";
  } else if (code === "accessNotConfigured" || code === "SERVICE_DISABLED") {
    type = "api_not_enabled"; message = "The Gmail API is not enabled on our side. The app owner needs to enable it in the Google Cloud project.";
  } else if (["quotaExceeded", "dailyLimitExceeded", "RESOURCE_EXHAUSTED"].includes(code)) {
    type = "quota_exceeded"; message = "Google's daily Gmail quota has been reached. Capture will retry automatically after the quota resets.";
  } else if (["rateLimitExceeded", "userRateLimitExceeded"].includes(code)) {
    type = "rate_limit"; message = "Gmail asked us to slow down. Retrying automatically.";
  } else if (!tokenEndpoint && response.status === 401) {
    type = "auth_failure"; message = "Gmail could not verify the saved login. Reconnect Gmail to resume capturing.";
  } else if (!tokenEndpoint && response.status === 404) {
    type = "message_fetch_failed"; message = "This email could not be fetched; it may have been deleted. Retry the backfill to check again.";
  }
  return new GmailApiError(response.status, type, message, detail);
}

export async function googleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try { return await fetch(input, init); }
  catch {
    throw new GmailApiError(0, "network_timeout", "Google could not be reached. We'll retry automatically; nothing for you to do.", "Google network request failed or timed out");
  }
}

async function readGoogleJson<T>(response: Response): Promise<T> {
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid JSON shape");
    return value as T;
  } catch {
    throw new GmailApiError(response.status, "unknown", "Google returned an unreadable response. Try again; contact the app owner if it continues.", `HTTP ${response.status}: invalid Google response`);
  }
}

async function throwForFailedResponse(response: Response): Promise<never> {
  throw await googleResponseError(response);
}

export type GmailMessageSummary = { id: string };

export type GmailMessage = {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  bodyText: string;
  internalDate: string;
};

export type GmailClient = {
  listMessages(
    pageToken: string | undefined,
    maxResults: number,
    query?: string
  ): Promise<{ messages: GmailMessageSummary[]; nextPageToken?: string }>;
  getMessage(id: string): Promise<GmailMessage>;
  listHistory(
    startHistoryId: string,
    maxResults: number,
    pageToken?: string
  ): Promise<{ addedMessageIds: string[]; newHistoryId: string; nextPageToken?: string }>;
  getCurrentHistoryId(): Promise<string>;
};

function base64UrlToText(data: string): string {
  const padded = data.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function findHeader(headers: { name: string; value: string }[], name: string): string {
  return headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

type GmailMessagePart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
};

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Real-world transactional emails (NayaPay's included) commonly nest the
// actual content below extra multipart wrappers -- a multipart/mixed or
// multipart/related layer (added the moment the template embeds an inline
// image, like a branded banner) sits above the multipart/alternative that
// holds the real text/plain and text/html parts. The previous version of
// this function only ever looked one level into payload.parts, so any
// such wrapper made it silently return "". This walks the whole MIME
// tree, collecting every text/plain and text/html part at any depth, and
// prefers a true text/plain body but falls back to HTML-stripped-to-text
// when no plain part exists anywhere (also a real case: a purely
// HTML-templated transactional email with no plain-text alternative).
function collectBodyParts(part: GmailMessagePart, plain: string[], html: string[]): void {
  if (part.body?.data) {
    if (part.mimeType === "text/html") {
      html.push(base64UrlToText(part.body.data));
    } else if (part.mimeType === "text/plain" || part.mimeType === undefined) {
      // No mimeType at all only happens for a simple, non-multipart
      // message (the whole payload IS the body, nothing to
      // disambiguate against) -- treat that the same as text/plain.
      // Any other explicit mimeType (image/*, application/* …) is an
      // attachment or inline image, never body text -- skip it rather
      // than mixing its decoded bytes into the parsed body.
      plain.push(base64UrlToText(part.body.data));
    }
  }
  for (const child of part.parts ?? []) {
    collectBodyParts(child, plain, html);
  }
}

function findPlainTextBody(payload: GmailMessagePart): string {
  const plain: string[] = [];
  const html: string[] = [];
  collectBodyParts(payload, plain, html);

  if (plain.join("\n").trim().length > 0) return plain.join("\n");
  if (html.length > 0) return stripHtmlToText(html.join("\n"));
  return "";
}

export function createGmailClient(accessToken: string): GmailClient {
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  return {
    async listMessages(pageToken, maxResults, query) {
      const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
      url.searchParams.set("q", query ?? NAYAPAY_QUERY);
      url.searchParams.set("maxResults", String(maxResults));
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const response = await googleFetch(url.toString(), { headers: authHeaders });
      if (!response.ok) await throwForFailedResponse(response);

      const json = (await readGoogleJson<{
        messages?: GmailMessageSummary[];
        nextPageToken?: string;
      }>(response));
      return { messages: json.messages ?? [], nextPageToken: json.nextPageToken };
    },

    async getMessage(id) {
      const response = await googleFetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`,
        { headers: authHeaders }
      );
      if (!response.ok) await throwForFailedResponse(response);

      const json = (await readGoogleJson<{
        id: string;
        threadId: string;
        internalDate: string;
        payload: {
          headers: { name: string; value: string }[];
          mimeType?: string;
          body?: { data?: string };
          parts?: GmailMessagePart[];
        };
      }>(response));
      if (!json.payload || !Array.isArray(json.payload.headers) || typeof json.id !== "string") throw new GmailApiError(response.status, "unknown", "Google returned an incomplete email response. Retry the backfill.", "Google email response missing required fields");

      return {
        id: json.id,
        threadId: json.threadId,
        internalDate: json.internalDate,
        subject: findHeader(json.payload.headers, "Subject"),
        from: findHeader(json.payload.headers, "From"),
        bodyText: findPlainTextBody(json.payload),
      };
    },

    async listHistory(startHistoryId, maxResults, pageToken) {
      const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/history");
      url.searchParams.set("startHistoryId", startHistoryId);
      url.searchParams.set("maxResults", String(maxResults));
      url.searchParams.set("historyTypes", "messageAdded");
      // Scoped to INBOX as a cheap first filter -- the authoritative
      // NayaPay-sender/subject check still happens per-message in
      // gmailAdapter.ts, since history.list cannot take a `q` search.
      url.searchParams.set("labelId", "INBOX");
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const response = await googleFetch(url.toString(), { headers: authHeaders });
      if (!response.ok) {
        // A too-old startHistoryId (long outage, expired watermark) comes
        // back as 404, distinct from every other failure -- the caller
        // can't just retry this one, it must reseed its watermark.
        if (response.status === 404) {
          throw new GmailApiError(404, "history_expired", "Gmail history watermark is no longer valid");
        }
        await throwForFailedResponse(response);
      }

      const json = (await readGoogleJson<{
        history?: { messagesAdded?: { message: { id: string } }[] }[];
        historyId?: string;
        nextPageToken?: string;
      }>(response));

      const addedMessageIds = (json.history ?? []).flatMap(
        (entry) => entry.messagesAdded?.map((added) => added.message.id) ?? []
      );

      return { addedMessageIds, newHistoryId: json.historyId ?? startHistoryId, nextPageToken: json.nextPageToken };
    },

    async getCurrentHistoryId() {
      const response = await googleFetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
        headers: authHeaders,
      });
      if (!response.ok) await throwForFailedResponse(response);

      const json = await readGoogleJson<{ historyId: string }>(response);
      if (typeof json.historyId !== "string" || !json.historyId) throw new GmailApiError(response.status, "unknown", "Google returned no inbox position. Try the backfill again.", "Google profile missing historyId");
      return json.historyId;
    },
  };
}
