import { and, eq, gte, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns, captureSkippedMessages, transactions } from "../db/schema";
import { logError } from "../errors";
import { sendNotification } from "./notificationEngine";
import { daysBetween, karachiToday } from "../utils/karachiDate";
import type { ConfigEnv } from "../config";

/**
 * Owner-only "the mail changed shape" checks. The watchdog proper watches the
 * job; these watch the mail, so a NayaPay wording change (zero matches, all
 * receipts unparsable) is noticed before users complain. Each rule is simple:
 *
 *  - review_ratio: at least 5 rows from the last 14 days, half or more waiting in review.
 *  - silence: a user who normally gets receipts (6+ in 45 days) has had none for
 *    4x their normal gap (clamped to 3..14 days) while capture itself is healthy.
 *  - new_subjects: NayaPay subjects that matched nothing, told once per subject shape.
 */
export const REVIEW_WINDOW_DAYS = 14;
export const REVIEW_MIN_ROWS = 5;
export const REVIEW_RATIO_THRESHOLD = 0.5;
export const CADENCE_WINDOW_DAYS = 45;
export const CADENCE_MIN_RECEIPTS = 6;
export const REALERT_AFTER_MS = 3 * 24 * 3_600_000;
const DAY_MS = 86_400_000;
const MAX_SUBJECTS_LISTED = 15;
const HEALTHY_WITHIN_MS = 3 * 3_600_000;

const isoDaysBefore = (today: string, days: number) => new Date(Date.parse(`${today}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

async function gmailRowsSince(db: DrizzleD1Database, userId: number, since: string) {
  return db.select({ date: transactions.date, reviewStatus: transactions.reviewStatus }).from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), isNull(transactions.deletedAt), gte(transactions.date, since)));
}

export async function reviewRatioDrift(db: DrizzleD1Database, userId: number, today = karachiToday()): Promise<string | null> {
  const rows = await gmailRowsSince(db, userId, isoDaysBefore(today, REVIEW_WINDOW_DAYS));
  if (rows.length < REVIEW_MIN_ROWS) return null;
  const pending = rows.filter((r) => r.reviewStatus === "pending_review").length;
  return pending / rows.length >= REVIEW_RATIO_THRESHOLD
    ? `${pending} of the last ${rows.length} captured emails (${REVIEW_WINDOW_DAYS} days) are waiting in review. The NayaPay email layout may have changed.` : null;
}

/** Days of quiet that count as silent for a user who gets `receipts` receipts in the cadence window. */
export function silenceThresholdDays(receipts: number): number {
  return Math.min(14, Math.max(3, 4 * (CADENCE_WINDOW_DAYS / Math.max(receipts, 1))));
}

export async function silenceDrift(db: DrizzleD1Database, userId: number, now = Date.now()): Promise<string | null> {
  const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  if (!run || run.runStatus !== "success") return null; // a broken job is the watchdog alert, not drift
  const lastOk = run.lastSuccessfulRun ? Date.parse(run.lastSuccessfulRun) : NaN;
  if (Number.isNaN(lastOk) || now - lastOk > HEALTHY_WITHIN_MS) return null;

  const today = karachiToday(now);
  const rows = await gmailRowsSince(db, userId, isoDaysBefore(today, CADENCE_WINDOW_DAYS));
  if (rows.length < CADENCE_MIN_RECEIPTS) return null;
  const lastReceiptMs = run.lastReceiptAt ? Date.parse(run.lastReceiptAt) : NaN;
  const lastRowDate = rows.reduce((max, r) => (r.date > max ? r.date : max), "");
  const quietDays = Number.isNaN(lastReceiptMs) ? daysBetween(today, lastRowDate) : (now - lastReceiptMs) / DAY_MS;
  const threshold = silenceThresholdDays(rows.length);
  return quietDays >= threshold
    ? `No NayaPay receipt for ${Math.floor(quietDays)} days; this user normally gets about ${rows.length} in ${CADENCE_WINDOW_DAYS} days (alert after ${Math.ceil(threshold)}). NayaPay may have changed its subjects.` : null;
}

type Memory = Record<string, string>;
function parseMemory(raw: string | null): Memory {
  try {
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === "object" && !Array.isArray(value) ? value as Memory : {};
  } catch { return {}; }
}

/**
 * Evaluates the three rules for one user and emails the owner one summary.
 * State is recorded only when the email went out, so a failed send is retried
 * on the next watchdog run. Never throws.
 */
export async function checkCaptureDrift(
  db: DrizzleD1Database, env: Partial<ConfigEnv>, userId: number, now = Date.now()
): Promise<{ findings: string[]; sent: boolean }> {
  try {
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    if (!run) return { findings: [], sent: false };
    const memory = parseMemory(run.driftAlerts);
    const before = JSON.stringify(memory);
    const due = (key: string) => !memory[key] || Number.isNaN(Date.parse(memory[key])) || now - Date.parse(memory[key]) >= REALERT_AFTER_MS;

    const ratio = await reviewRatioDrift(db, userId, karachiToday(now));
    const silence = await silenceDrift(db, userId, now);
    const fired: { key: string; text: string }[] = [];
    if (ratio && due("review_ratio")) fired.push({ key: "review_ratio", text: ratio });
    if (silence && due("silence")) fired.push({ key: "silence", text: silence });
    // A rule that stopped firing forgets its memory, so a recurrence is announced again.
    if (!ratio) delete memory.review_ratio;
    if (!silence) delete memory.silence;

    const unmatched = await db.select({ id: captureSkippedMessages.id, subjectKey: captureSkippedMessages.subjectKey, notified: captureSkippedMessages.ownerNotifiedAt }).from(captureSkippedMessages)
      .where(and(eq(captureSkippedMessages.userId, userId), eq(captureSkippedMessages.reason, "unmatched_subject")));
    const alreadyAnnounced = new Set(unmatched.filter((r) => r.notified).map((r) => r.subjectKey));
    const fresh = unmatched.filter((r) => !r.notified);
    // A subject shape is announced once; later messages with the same shape are marked quietly.
    const subjects = new Map<string, number>();
    for (const row of fresh) if (!alreadyAnnounced.has(row.subjectKey)) subjects.set(row.subjectKey, (subjects.get(row.subjectKey) ?? 0) + 1);

    const subjectLines = [...subjects].slice(0, MAX_SUBJECTS_LISTED).map(([key, count]) => `  - "${key}" x${count}`).join("\n");
    const findings = [...fired.map((f) => f.text), ...(subjects.size ? [`${subjects.size} NayaPay subject shape(s) matched no known template:\n${subjectLines}`] : [])];
    if (findings.length === 0) {
      for (const row of fresh) await db.update(captureSkippedMessages).set({ ownerNotifiedAt: new Date(now).toISOString() }).where(eq(captureSkippedMessages.id, row.id));
      if (JSON.stringify(memory) !== before) await db.update(captureRuns).set({ driftAlerts: JSON.stringify(memory) }).where(eq(captureRuns.id, run.id));
      return { findings, sent: false };
    }

    await sendNotification(env, {
      subject: `[${env.ENV_NAME ?? "dev"}] Gmail capture drift for user ${userId}`,
      body: `${findings.join("\n\n")}\n\nThese are about the mail, not the job: check recent NayaPay emails and add a template or fixture if a layout changed.`,
    });
    for (const f of fired) memory[f.key] = new Date(now).toISOString();
    await db.update(captureRuns).set({ driftAlerts: JSON.stringify(memory) }).where(eq(captureRuns.id, run.id));
    // Each unrecognised subject shape is announced once, even if it recurs.
    for (const row of fresh) await db.update(captureSkippedMessages).set({ ownerNotifiedAt: new Date(now).toISOString() }).where(eq(captureSkippedMessages.id, row.id));
    return { findings, sent: true };
  } catch (err) {
    logError("capture.drift", err, { userId });
    return { findings: [], sent: false };
  }
}
