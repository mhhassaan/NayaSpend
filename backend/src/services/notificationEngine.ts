import { AppError, configMissing, logError } from "../errors";
import { safeGoogleDetail } from "../adapters/gmailClient";
import type { ConfigEnv } from "../config";
import { TEXT_SOURCES } from "../emails/textSources";
import type { TemplateAlias } from "../emails/templates";

export type Notification = { subject: string; body: string };

/** Shared Resend sender; switch with the EMAIL_FROM var once nayaspend.app is verified in Resend. */
export const DEFAULT_FROM_ADDRESS = "NayaSpend <alerts@resend.dev>";
const FROM_ADDRESS = DEFAULT_FROM_ADDRESS;

type NotificationEnv = Pick<ConfigEnv, "RESEND_API_KEY" | "NOTIFICATION_EMAIL" | "EMAIL_FROM">;

/**
 * Shared delivery layer for every alert (Gmail capture health, budget,
 * bill reminders). Contains no trigger-evaluation logic itself -- callers
 * decide when/what to send.
 *
 * Deliberately depends on only its own two secrets, not the full
 * loadConfig -- an alert is most needed exactly when something else is
 * broken, and a missing/invalid Gmail secret must never also silence the
 * Watchdog's ability to say so.
 */
export async function sendNotification(
  env: Partial<NotificationEnv>,
  notification: Notification
): Promise<void> {
  if (!env.RESEND_API_KEY?.trim() || !env.NOTIFICATION_EMAIL?.trim()) {
    throw configMissing(!env.RESEND_API_KEY?.trim() ? "RESEND_API_KEY" : "NOTIFICATION_EMAIL");
  }

  let response: Response;
  try {
  response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM?.trim() || FROM_ADDRESS,
      to: [env.NOTIFICATION_EMAIL],
      subject: notification.subject,
      text: notification.body,
    }),
  });

  } catch {
    const err = new AppError("notification_failed", 502, "The notification could not be sent.", "The app owner should check notification delivery.", "Resend network request failed");
    logError("notification.send", err);
    throw err;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { name?: unknown } | null;
    const reason = typeof body?.name === "string" ? safeGoogleDetail(body.name) : "unknown";
    const err = new AppError("notification_failed", 502, "The notification could not be sent.", "The app owner should check notification delivery.", `Resend HTTP ${response.status}: ${reason}`);
    logError("notification.send", err);
    throw err;
  }
}

type EmailEnv = Pick<ConfigEnv, "RESEND_API_KEY" | "EMAIL_FROM">;
export type TemplateVariables = Record<string, string | number>;
export type TemplateEmail = { to: string; template: TemplateAlias; subject: string; variables: TemplateVariables };

// Resend limits a template variable string to 2000 characters.
const MAX_VARIABLE_LENGTH = 2000;

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// A missing value with no fallback is a Resend validation error, so empty strings become "-".
function clean(value: string | number, escape: boolean): string | number {
  if (typeof value === "number") return value;
  const text = value.trim().slice(0, MAX_VARIABLE_LENGTH) || "-";
  return escape ? escapeHtml(text) : text;
}

function fillPlainText(template: TemplateAlias, variables: TemplateVariables): string {
  const source = TEXT_SOURCES[template] ?? "";
  return source.replace(/\{\{\{(\w+)\}\}\}/g, (_match, key: string) => String(key in variables ? clean(variables[key], false) : ""));
}

async function postEmail(apiKey: string, payload: Record<string, unknown>): Promise<Response> {
  try {
    return await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    const err = new AppError("notification_failed", 502, "The notification could not be sent.", "The app owner should check notification delivery.", "Resend network request failed");
    logError("notification.send", err);
    throw err;
  }
}

async function failFromResponse(response: Response): Promise<never> {
  const body = await response.json().catch(() => null) as { name?: unknown } | null;
  const reason = typeof body?.name === "string" ? safeGoogleDetail(body.name) : "unknown";
  const err = new AppError("notification_failed", 502, "The notification could not be sent.", "The app owner should check notification delivery.", `Resend HTTP ${response.status}: ${reason}`);
  logError("notification.send", err);
  throw err;
}

/**
 * Sends a published Resend template (by alias). String variables are HTML-escaped
 * here because Resend's escaping of `{{{KEY}}}` is undocumented. If Resend rejects
 * the template itself (404 not found / 422 validation), the same alert goes out
 * once more as plain text built from the template's .txt twin, and both outcomes
 * are logged, so a missing or unpublished template never loses an alert.
 */
export async function sendTemplate(env: Partial<EmailEnv>, email: TemplateEmail): Promise<{ via: "template" | "plain_text" }> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) throw configMissing("RESEND_API_KEY");
  const from = env.EMAIL_FROM?.trim() || DEFAULT_FROM_ADDRESS;

  const escaped: TemplateVariables = {};
  for (const [key, value] of Object.entries(email.variables)) escaped[key] = clean(value, true);

  const response = await postEmail(apiKey, { from, to: [email.to], subject: email.subject, template: { id: email.template, variables: escaped } });
  if (response.ok) return { via: "template" };
  if (response.status !== 404 && response.status !== 422) return failFromResponse(response);

  logError("notification.template", new AppError("notification_failed", 502, "Resend rejected the email template.", undefined, `Resend HTTP ${response.status} for template ${email.template}; falling back to plain text`));
  const fallback = await postEmail(apiKey, { from, to: [email.to], subject: email.subject, text: fillPlainText(email.template, email.variables) });
  if (!fallback.ok) return failFromResponse(fallback);
  logError("notification.template", new AppError("notification_failed", 502, "Plain-text fallback sent.", undefined, `Template ${email.template} was not usable; the alert was delivered as plain text`));
  return { via: "plain_text" };
}
