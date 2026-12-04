import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { bills, budgets, captureRuns, captureSkippedMessages, cardAuthorizations, gmailCredentials, subscriptions, transactions, users } from "../db/schema";
import { isStaleAuthError } from "./captureState";

// First-run setup state, one JSON document per user (users.onboarding, migration 0016) so setup is
// resumable on another device. The checklist ("connect Gmail, review N, set a plan, check bills") is NOT
// stored: the app derives it from the data it already has. Only what cannot be derived lives here.

/** Where the setup flow is. welcome and trust are the full-screen steps; reading is the live dashboard while
 *  the first Gmail read runs; app means the flow is over and only the checklist and page hints remain. */
export const ONBOARDING_STEPS = ["welcome", "trust", "reading", "app"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** The pages that can show one contextual hint. */
export const HINT_KEYS = ["dashboard", "transactions", "budgets", "bills", "subscriptions"] as const;
export type HintKey = (typeof HINT_KEYS)[number];

export type OnboardingState = {
  step: OnboardingStep;
  /** The "Getting set up" card was hidden by the user. */
  dismissed: boolean;
  /** Pages whose one-time hint was dismissed. */
  hintsSeen: HintKey[];
  /** "Skip tips": no more hints anywhere. */
  tipsOff: boolean;
  /** ISO time setup finished (or was never needed, for users who already had data). */
  completedAt: string | null;
};

export const START_STATE: OnboardingState = { step: "welcome", dismissed: false, hintsSeen: [], tipsOff: false, completedAt: null };

/** Reads the stored JSON defensively: anything unreadable or off-shape counts as never saved. */
export function parseOnboarding(raw: string | null | undefined): OnboardingState | null {
  if (!raw) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const hints = Array.isArray(v.hintsSeen) ? v.hintsSeen.filter((h): h is HintKey => (HINT_KEYS as readonly unknown[]).includes(h)) : [];
  return {
    step: (ONBOARDING_STEPS as readonly unknown[]).includes(v.step) ? (v.step as OnboardingStep) : "welcome",
    dismissed: v.dismissed === true,
    hintsSeen: [...new Set(hints)],
    tipsOff: v.tipsOff === true,
    completedAt: typeof v.completedAt === "string" && !Number.isNaN(Date.parse(v.completedAt)) ? v.completedAt : null,
  };
}

async function save(db: DrizzleD1Database, userId: number, state: OnboardingState): Promise<void> {
  await db.update(users).set({ onboarding: JSON.stringify(state) }).where(eq(users.id, userId));
}

/** A user who already has Gmail connected or any data is not new, whatever the column says. */
async function alreadyUsesTheApp(db: DrizzleD1Database, userId: number): Promise<boolean> {
  const has = async (table: typeof gmailCredentials | typeof transactions | typeof bills | typeof budgets) => {
    const [row] = await db.select({ id: table.id }).from(table).where(eq(table.userId, userId)).limit(1);
    return !!row;
  };
  return (await has(gmailCredentials)) || (await has(transactions)) || (await has(bills)) || (await has(budgets));
}

/**
 * The user's setup state. A NULL column is settled here, once: a user who already uses the app is marked
 * complete, with the card and the tips off (so setup is never shown to them), a new one starts at the welcome step. Both are saved, so the
 * answer does not change later when the user connects Gmail or adds a purchase.
 */
export async function getOnboarding(db: DrizzleD1Database, userId: number, nowIso = new Date().toISOString()): Promise<OnboardingState> {
  const [row] = await db.select({ onboarding: users.onboarding }).from(users).where(eq(users.id, userId));
  const stored = parseOnboarding(row?.onboarding);
  if (stored) return stored;
  const state: OnboardingState = (await alreadyUsesTheApp(db, userId))
    // No card and no tips for someone who has been using the app all along.
    ? { ...START_STATE, step: "app", dismissed: true, tipsOff: true, completedAt: nowIso }
    : { ...START_STATE };
  await save(db, userId, state);
  return state;
}

export type OnboardingPatch = Partial<{ step: OnboardingStep; dismissed: boolean; hintsSeen: HintKey[]; tipsOff: boolean; completed: true }>;

/** Validates a PATCH body. Returns the patch, or the message to send back with a 400. */
export function validatePatch(body: Record<string, unknown>): { patch: OnboardingPatch } | { error: string } {
  const allowed = ["step", "dismissed", "hintsSeen", "tipsOff", "completed"];
  const patch: OnboardingPatch = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.includes(key)) return { error: `${key} is not a setup field. Use ${allowed.join(", ")}` };
    if (key === "step") {
      if (!(ONBOARDING_STEPS as readonly unknown[]).includes(value)) return { error: `step must be one of ${ONBOARDING_STEPS.join(", ")}` };
      patch.step = value as OnboardingStep;
    } else if (key === "hintsSeen") {
      if (!Array.isArray(value) || value.length > HINT_KEYS.length || !value.every((h) => (HINT_KEYS as readonly unknown[]).includes(h))) return { error: `hintsSeen must be a list of ${HINT_KEYS.join(", ")}` };
      patch.hintsSeen = value as HintKey[];
    } else if (key === "completed") {
      if (value !== true) return { error: "completed can only be set to true" };
      patch.completed = true;
    } else {
      if (typeof value !== "boolean") return { error: `${key} must be true or false` };
      patch[key as "dismissed" | "tipsOff"] = value;
    }
  }
  if (Object.keys(patch).length === 0) return { error: "Send at least one setup field to change" };
  return { patch };
}

export async function patchOnboarding(db: DrizzleD1Database, userId: number, patch: OnboardingPatch, nowIso = new Date().toISOString()): Promise<OnboardingState> {
  const current = await getOnboarding(db, userId, nowIso);
  const next: OnboardingState = {
    ...current,
    ...(patch.step ? { step: patch.step } : {}),
    ...(patch.dismissed !== undefined ? { dismissed: patch.dismissed } : {}),
    ...(patch.tipsOff !== undefined ? { tipsOff: patch.tipsOff } : {}),
    // A union, so two devices dismissing different hints never undo each other.
    ...(patch.hintsSeen ? { hintsSeen: [...new Set([...current.hintsSeen, ...patch.hintsSeen])] } : {}),
    ...(patch.completed ? { completedAt: current.completedAt ?? nowIso, step: "app" as const } : {}),
  };
  await save(db, userId, next);
  return next;
}

export type ImportProgress = {
  gmail: {
    connected: boolean;
    /** Connected, the first read of past emails has not finished, and nothing has failed. */
    reading: boolean;
    /** A capture run holds the lease right now. */
    running: boolean;
    /** The capture failed since Gmail was connected; the read has stopped and Capture Health has the next step. */
    failed: boolean;
    errorType: string | null;
  };
  /** NayaPay emails looked at so far (purchases, card authorizations, and the ones set aside). There is no total: Gmail gives none. */
  emails: number;
  purchases: number;
  /** Bills found in NayaPay bill notices. */
  bills: number;
  subscriptions: number;
  /** Purchases waiting for a look (every source). */
  review: number;
  /** The newest few purchases read from email, newest first. Amounts are positive paisa. */
  recent: { vendor: string; amount: number; kind: "spend" | "income"; date: string }[];
};

const RECENT = 3;

/** What the first Gmail read has found so far. Cheap COUNTs, safe to poll every few seconds. */
export async function getImportProgress(db: DrizzleD1Database, userId: number, nowIso = new Date().toISOString()): Promise<ImportProgress> {
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const live = and(eq(transactions.userId, userId), isNull(transactions.deletedAt));
  const [credentials] = await db.select({ connectedAt: gmailCredentials.connectedAt }).from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
  const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
  const [gmailRows, skipped, authorizations, purchases, billsFound, subs, review] = await Promise.all([
    n(db.select({ n: count() }).from(transactions).where(and(live, eq(transactions.source, "gmail_email")))),
    n(db.select({ n: count() }).from(captureSkippedMessages).where(eq(captureSkippedMessages.userId, userId))),
    n(db.select({ n: count() }).from(cardAuthorizations).where(eq(cardAuthorizations.userId, userId))),
    n(db.select({ n: count() }).from(transactions).where(and(live, eq(transactions.source, "gmail_email"), eq(transactions.reviewStatus, "committed")))),
    n(db.select({ n: count() }).from(bills).where(and(eq(bills.userId, userId), eq(bills.source, "email")))),
    n(db.select({ n: count() }).from(subscriptions).where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, ["active", "watching"])))),
    n(db.select({ n: count() }).from(transactions).where(and(live, eq(transactions.reviewStatus, "pending_review")))),
  ]);
  const recent = await db.select({ vendor: transactions.vendorRaw, amount: transactions.amount, date: transactions.date }).from(transactions)
    .where(and(live, eq(transactions.source, "gmail_email"), eq(transactions.reviewStatus, "committed")))
    .orderBy(desc(transactions.date), desc(transactions.id)).limit(RECENT);

  const connected = !!credentials;
  // A failure recorded before the latest (re)connect describes the old login, not this read.
  const failed = connected && !!run && (run.runStatus === "api_call_failed" || run.runStatus === "partial")
    && !isStaleAuthError(run, credentials?.connectedAt)
    && (!credentials?.connectedAt || !run.lastAttemptedRun || Date.parse(run.lastAttemptedRun) >= Date.parse(credentials.connectedAt));
  return {
    gmail: {
      connected,
      reading: connected && !run?.backfillCompletedAt && !failed,
      running: !!run?.leaseUntil && run.leaseUntil > nowIso,
      failed,
      errorType: failed ? run!.errorType ?? "unknown" : null,
    },
    emails: gmailRows + skipped + authorizations,
    purchases,
    bills: billsFound,
    subscriptions: subs,
    review,
    recent: recent.map((r) => ({ vendor: r.vendor, amount: Math.abs(r.amount), kind: r.amount < 0 ? "spend" : "income", date: r.date })),
  };
}
