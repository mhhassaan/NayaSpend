import { AppError, configMissing, logError } from "../errors";
import { safeGoogleDetail } from "../adapters/gmailClient";
import type { ConfigEnv } from "../config";

export type Notification = { subject: string; body: string };

const FROM_ADDRESS = "NayaSpend <alerts@resend.dev>";

type NotificationEnv = Pick<ConfigEnv, "RESEND_API_KEY" | "NOTIFICATION_EMAIL">;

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
      from: FROM_ADDRESS,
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
