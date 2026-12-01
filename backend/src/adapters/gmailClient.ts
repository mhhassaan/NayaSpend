import { extractLogoFileId } from "./nayapayLogo";

// Gmail searches used by backfill and the live sweep. The scope RULE is one
// predicate (nayapayScope.ts) applied to every message either path fetches;
// these strings only decide what Gmail lists.
//
// Backfill walks the whole mailbox, so it lists only subjects that can become
// a row (a promo per page would slow it down for nothing). The live sweep lists
// all NayaPay mail in a short window so an unrecognised subject is seen, counted
// and reported instead of never being listed at all.
export const NAYAPAY_SENDER_QUERY = "from:nayapay.com";
export const NAYAPAY_QUERY = 'from:nayapay.com (subject:"You spent" OR subject:"You sent" OR subject:"You got" OR subject:"You subscribed" OR subject:"You topped up" OR subject:"You recharged" OR subject:"Cash withdrawal" OR subject:"reversed" OR subject:"Card Authorization")';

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
    type = "message_fetch_failed"; message = "This email could not be fetched; it was probably deleted, so it is skipped.";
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
  /** First Authentication-Results header (Gmail's own SPF/DKIM/DMARC verdict); absent on fakes. */
  authenticationResults?: string;
  /** Validated NayaPay merchant-logo fileId found in the HTML body, or null. */
  logoFileId?: string | null;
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

function base64UrlToBytes(data: string): Uint8Array {
  // atob tolerates missing padding; Gmail's base64url omits it.
  const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// workerd's TextDecoder treats windows-1252 as plain Latin-1 (0x80-0x9F stay control
// characters), unlike browsers. The WHATWG mapping for that block is applied by hand,
// because the curly quotes and euro sign live there. Browsers also decode
// iso-8859-1 / us-ascii labels as windows-1252, so the same table serves them.
const CP1252_HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
const CP1252_LABELS = new Set(["windows-1252", "cp1252", "x-cp1252", "iso-8859-1", "latin1", "l1", "us-ascii", "ascii", "iso_8859-1"]);

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? "utf-8").trim().replace(/^["']|["']$/g, "").toLowerCase() || "utf-8";
  if (CP1252_LABELS.has(label)) {
    let out = "";
    for (const byte of bytes) out += byte >= 0x80 && byte <= 0x9f ? CP1252_HIGH[byte - 0x80] : String.fromCharCode(byte);
    return out;
  }
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    // Unknown or unsupported charset label: UTF-8 is the best remaining guess.
    return new TextDecoder().decode(bytes);
  }
}

function findHeader(headers: { name: string; value: string }[], name: string): string {
  return headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

type GmailMessagePart = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailMessagePart[];
};

function partCharset(part: GmailMessagePart): string | undefined {
  const contentType = findHeader(part.headers ?? [], "Content-Type");
  return contentType.match(/charset\s*=\s*"?([^";\s]+)"?/i)?.[1];
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢",
  deg: "°", times: "×", laquo: "«", raquo: "»", shy: "", zwnj: "", zwj: "",
};

/** Decodes numeric and the common named entities in ONE pass, so `&amp;lt;` stays `&lt;` and is never double-decoded. */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,9}));/g, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name) return NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex as string, 16);
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
    return String.fromCodePoint(code);
  });
}

/**
 * HTML to receipt text. Every block, row and cell boundary becomes whitespace
 * (cells a space, blocks a newline) so label/value pairs never glue together
 * ("Amount PaidRs. 301"). Comments, including Outlook's `<!--[if mso]>...<![endif]-->`
 * wrappers, are removed whole before tags are touched.
 */
export function stripHtmlToText(html: string): string {
  const withoutComments = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[[^\]]*\]>/g, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "");
  const text = withoutComments
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/?\s*(?:p|div|tr|li|ul|ol|table|tbody|thead|tfoot|section|article|header|footer|h[1-6]|blockquote|hr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(text)
    .replace(/[ ​‌‍⁠﻿]/g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// Real-world transactional emails (NayaPay's included) nest the actual content
// below extra multipart wrappers (mixed > related > alternative), so this walks
// the whole MIME tree, collecting every text/plain and text/html part at any
// depth, each decoded with its own declared charset. Gmail already removes the
// base64/quoted-printable transfer encoding from `body.data`.
function collectBodyParts(part: GmailMessagePart, plain: string[], html: string[]): void {
  if (part.body?.data) {
    const text = decodeBytes(base64UrlToBytes(part.body.data), partCharset(part));
    if (part.mimeType === "text/html") {
      html.push(text);
    } else if (part.mimeType === "text/plain" || part.mimeType === undefined) {
      // No mimeType only happens for a simple, non-multipart message (the
      // whole payload IS the body). Any other explicit type (image/*,
      // application/*) is an attachment or inline image, never body text.
      plain.push(text);
    }
  }
  for (const child of part.parts ?? []) collectBodyParts(child, plain, html);
}

// Receipt vocabulary used to tell a real body from a "view this email in your
// browser" stub: labels NayaPay's templates carry, plus money tokens.
const RECEIPT_SIGNALS = [
  /\bAmount\s+(?:Paid|Sent|Received|Withdrawn|Details)\b/gi, /\bTotal\s+Amount\b/gi, /\bMerchant\s+Details\b/gi,
  /\bTransaction\s+(?:ID|Amount|Details)\b/gi, /\byou have authorized\b/gi,
  /\b(?:Rs\.?|PKR)\s*\d/gi, /\bwas unsuccessful\b/gi, /\breversed\b/gi, /\bfailed\b/gi, /\bBilling Details\b/gi,
];

function receiptScore(text: string): number {
  return RECEIPT_SIGNALS.reduce((sum, pattern) => sum + (text.match(pattern)?.length ?? 0), 0);
}

function findLogoFileId(payload: GmailMessagePart): string | null {
  const plain: string[] = [];
  const html: string[] = [];
  collectBodyParts(payload, plain, html);
  return extractLogoFileId(html.join(" "));
}

/** Prefers the body that actually carries the receipt; on a tie, the longer one. */
function findPlainTextBody(payload: GmailMessagePart): string {
  const plain: string[] = [];
  const html: string[] = [];
  collectBodyParts(payload, plain, html);

  const plainText = plain.join("\n").trim();
  const htmlText = html.length > 0 ? stripHtmlToText(html.join("\n")) : "";
  if (!htmlText) return plainText;
  if (!plainText) return htmlText;
  const plainScore = receiptScore(plainText);
  const htmlScore = receiptScore(htmlText);
  if (htmlScore !== plainScore) return htmlScore > plainScore ? htmlText : plainText;
  return htmlText.length > plainText.length ? htmlText : plainText;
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
      if (!json.payload || !Array.isArray(json.payload.headers) || typeof json.id !== "string") throw new GmailApiError(response.status, "unknown", "Google returned an incomplete email response. Capture will retry automatically.", "Google email response missing required fields");

      return {
        id: json.id,
        threadId: json.threadId,
        internalDate: json.internalDate,
        subject: findHeader(json.payload.headers, "Subject"),
        from: findHeader(json.payload.headers, "From"),
        bodyText: findPlainTextBody(json.payload),
        logoFileId: findLogoFileId(json.payload),
        authenticationResults: findHeader(json.payload.headers, "Authentication-Results") || undefined,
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
