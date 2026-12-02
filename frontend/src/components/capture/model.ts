import type { GmailErrorType } from "../../../../backend/src/adapters/gmailClient";
import type { GmailStatus } from "../../api/account";
import type { Transaction } from "../../types/transaction";
import { categoryArt } from "../dashboard/model";
import { dshort, live, nameOf, parseProvenance, plural, rs, weekday } from "../transactions/model";
import { maskAccountNumbers } from "../../utils/mask";

// Pure helpers for the Capture Health page (draft C3 "Split, like Transactions"). No React in here.

/* ---------- what the server tells us ---------- */
export type CaptureHealthData = {
  runStatus: "success" | "job_did_not_run" | "api_call_failed" | "partial"; // partial: some mail captured, then a fetch failed; retried like a failure
  lastAttemptedRun: string | null;
  lastSuccessfulRun: string | null;
  errorType: GmailErrorType | null;
  errorDetail?: string | null;
  /** When Gmail was last (re)connected; null for logins from before the server remembered it. */
  connectedAt?: string | null;
  /** The server's verdict: nothing has checked Gmail since it was (re)connected, so any old error is history. */
  awaitingFirstCheck?: boolean;
  /** The newest NayaPay email read, null if none yet; absent from older servers. */
  lastEmail?: LastEmail | null;
  /** The last check's counters; absent from older servers. */
  lastRunScanned?: number | null;
  lastRunCommitted?: number | null;
  lastRunQuarantined?: number | null;
};
export type BackfillTotals = { processed: number; committed: number; quarantined: number; fetchFailed: number };
export type BfStatus = "idle" | "running" | "pausing" | "paused" | "done" | "error";

export function backfillSummary(totals: BackfillTotals): string {
  return `${totals.processed} message${totals.processed === 1 ? "" : "s"} processed, ${totals.committed} added, ${totals.quarantined} need review${totals.fetchFailed > 0 ? `, ${totals.fetchFailed} failed to fetch` : ""}`;
}

/** The subjects the server looks for. Mirrors NAYAPAY_QUERY in backend/src/adapters/gmailClient.ts (a test keeps them in step). */
export const SUBJECTS = ["You spent", "You sent", "You got", "You subscribed", "You topped up", "You recharged", "Cash withdrawal", "reversed", "Card Authorization", "You paid", "Refund for your transaction"];
export const STALE_HOURS = 30;
export const WINDOW_DAYS = 14;

/* ---------- time ---------- */
export const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
};
const pad = (n: number) => String(n).padStart(2, "0");
export const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Calendar date (YYYY-MM-DD) `days` before `now`, in the person's own day. */
export const daysBefore = (now: number, days: number) => { const d = new Date(now); d.setDate(d.getDate() - days); return isoLocal(d); };
/** "just now", "38 min ago", "3 h ago", "yesterday", "4 days ago". */
export function agoTxt(at: number, now: number): string {
  const m = Math.round((now - at) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const days = Math.round(m / 1440);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
const dateOf = (at: number) => dshort(isoLocal(new Date(at)));

/* ---------- the connection, as one situation ---------- */
export type StateKey = "never" | "connecting" | "healthy" | "revoked" | "misconfigured" | "temporary" | "stale";
export type Situation = {
  key: StateKey;
  errorType: GmailErrorType | null;
  attempt: number | null;
  success: number | null;
  /** connecting only: the first read of past emails is actually running. */
  reading: boolean;
  /** connecting only: Gmail was just (re)connected and nothing has checked it yet, so no old error applies. */
  checking?: boolean;
};

const REVOKED = new Set<string>(["auth_failure", "token_revoked", "insufficient_permissions"]);
const OWNER = new Set<string>(["client_misconfigured", "api_not_enabled"]);

/** How often the page and the sidebar re-read while waiting for the first check, and when they give up and show the real state. */
export const CONNECTING_POLL_MS = 5000;
export const CONNECTING_MAX_MS = 3 * 60_000;

/**
 * True while Gmail was just (re)connected and nothing has checked it since. The server decides
 * (awaitingFirstCheck); only an older server that doesn't say falls back to "just came back from Google
 * and the stored error is a sign-in error". After CONNECTING_MAX_MS the real state is shown instead.
 */
export function isAwaitingFirstCheck(health: CaptureHealthData, justConnected: boolean, now: number): boolean {
  const at = ms(health.connectedAt);
  if (at != null && now - at >= CONNECTING_MAX_MS) return false;
  return health.awaitingFirstCheck ?? (justConnected && REVOKED.has(health.errorType ?? ""));
}

/** The react-query refetchInterval for ["capture-health"] and ["account"]: poll while waiting for the first check. */
export function connectingPoll(health: CaptureHealthData | undefined, now = Date.now()): number | false {
  return health && isAwaitingFirstCheck(health, false, now) ? CONNECTING_POLL_MS : false;
}

export function situationOf(health: CaptureHealthData, ctx: { accountStatus: GmailStatus | undefined; justConnected: boolean; bf: BfStatus; now: number }): Situation {
  const attempt = ms(health.lastAttemptedRun), success = ms(health.lastSuccessfulRun);
  const base = { errorType: health.errorType, attempt, success };
  const firstSync = health.runStatus === "job_did_not_run" && !attempt && !success;
  const bfActive = ["running", "pausing", "paused", "error"].includes(ctx.bf);
  const connectedNow = ctx.justConnected || ctx.accountStatus === "connected";

  // Reconnected, first check still to come: whatever error is stored belongs to the old login.
  if (isAwaitingFirstCheck(health, ctx.justConnected, ctx.now)) return { ...base, errorType: null, key: "connecting", reading: ctx.bf === "running" || ctx.bf === "pausing", checking: true };

  if (ctx.accountStatus === "needs_reconnect" && !ctx.justConnected) return { ...base, key: "revoked", errorType: health.errorType ?? "token_revoked", reading: false };
  if (firstSync && (connectedNow || bfActive)) {
    // Right after connecting, the hourly check has not run yet, so health still reads like a fresh install.
    if (ctx.bf === "done") return { ...base, key: "healthy", reading: false };
    return { ...base, key: "connecting", reading: ctx.bf === "running" || ctx.bf === "pausing" };
  }
  if (firstSync && !health.errorDetail) return { ...base, key: "never", reading: false };
  if (ctx.accountStatus === "not_connected" && !ctx.justConnected && !bfActive && !success) return { ...base, key: "never", reading: false };

  if (health.runStatus === "success") {
    const late = attempt != null && ctx.now - attempt > STALE_HOURS * 36e5;
    return { ...base, key: late ? "stale" : "healthy", reading: false };
  }
  if (health.runStatus === "job_did_not_run") return { ...base, key: "stale", reading: false };
  const type = health.errorType ?? "unknown";
  if (REVOKED.has(type)) return { ...base, key: "revoked", reading: false };
  if (OWNER.has(type)) return { ...base, key: "misconfigured", reading: false };
  // A temporary failure means "we'll retry at the next hourly check" — only true while checks are still running.
  // If nothing has been attempted for STALE_HOURS, the honest state is "checks stopped".
  const late = attempt == null || ctx.now - attempt > STALE_HOURS * 36e5;
  return { ...base, key: late ? "stale" : "temporary", reading: false };
}

// Wording follows the backend Watchdog alert (watchdog.ts's reasonFor) so the page and the alert that led here agree.
type Failure = { headline: string; message: string; pre: string; fx: string; post: string; pill: string };
export const FAILURE_MESSAGES: Record<GmailErrorType, Failure> = {
  token_revoked: { headline: "Gmail needs reconnecting", message: "Gmail access has expired or was revoked. Reconnect Gmail to resume capturing.", pre: "Gmail needs you to ", fx: "sign in again", post: ".", pill: "Sign in again" },
  auth_failure: { headline: "Let's reconnect Gmail.", message: "Your Gmail authorization is no longer valid, so email capture is paused. Reconnect Gmail to resume capturing.", pre: "Gmail needs you to ", fx: "sign in again", post: ".", pill: "Sign in again" },
  insufficient_permissions: { headline: "Gmail read permission is missing", message: "Gmail read access was not granted. Reconnect Gmail and select the permission to read email.", pre: "Gmail needs you to ", fx: "allow read access", post: ".", pill: "Sign in again" },
  client_misconfigured: { headline: "Our Google connection needs fixing", message: "NayaSpend's connection to Google is misconfigured on our side. Reconnecting will not fix this — the app owner needs to update the Google credentials.", pre: "NayaSpend has a ", fx: "setup problem", post: " on our side.", pill: "Setup problem" },
  api_not_enabled: { headline: "Our Gmail API needs enabling", message: "The Gmail API is not enabled on our side. The app owner needs to enable it in the Google Cloud project.", pre: "NayaSpend has a ", fx: "setup problem", post: " on our side.", pill: "Setup problem" },
  google_unavailable: { headline: "Waiting for Google", message: "Google is not responding. We'll retry automatically; nothing for you to do.", pre: "Gmail is ", fx: "down for a moment", post: ".", pill: "Gmail is down" },
  network_timeout: { headline: "Waiting for Google", message: "Google is not responding. We'll retry automatically; nothing for you to do.", pre: "Gmail is ", fx: "down for a moment", post: ".", pill: "Gmail is down" },
  rate_limit: { headline: "Capture is waiting", message: "Gmail asked us to slow down. Retrying automatically.", pre: "Gmail asked us to ", fx: "slow down", post: ".", pill: "Capture is waiting" },
  history_expired: { headline: "Catching up on your inbox", message: "We lost our place in your inbox and are catching up from the last backfill.", pre: "We're ", fx: "catching up", post: " on your inbox.", pill: "Catching up" },
  quota_exceeded: { headline: "Waiting for Gmail's quota to reset", message: "Google's daily Gmail quota has been reached. Capture will retry automatically after the quota resets; nothing for you to do.", pre: "Gmail's daily limit was ", fx: "reached", post: ".", pill: "Capture is waiting" },
  message_fetch_failed: { headline: "An email could not be read", message: "An email could not be fetched; it may have been deleted. Run a backfill to check again.", pre: "One email ", fx: "couldn't be read", post: ".", pill: "Capture is waiting" },
  unknown: { headline: "Capture could not finish", message: "Gmail sync is failing. Run a backfill to try again; contact the app owner if it continues.", pre: "Capture ", fx: "couldn't finish", post: ".", pill: "Capture is waiting" },
};
export const failureFor = (type: GmailErrorType | null): Failure => FAILURE_MESSAGES[type ?? "unknown"] ?? FAILURE_MESSAGES.unknown;

/* ---------- what each state says ---------- */
export type Tone = "good" | "bad" | "amber" | "accent" | "muted";
export type Act = "refresh" | "connect" | "reconnect" | "copy" | "pause" | "resume" | "past" | "review" | "none";
export type Display = {
  problem: boolean;
  tone: Tone;
  emoji: string;
  pre: string;
  fx: string;
  post: string;
  pill: { tone: Tone; text: string; more: string; live: boolean };
  primary: { label: string; act: Act };
  pop: { title: string; cause: string; works: string };
  lead: { art: string; icon?: string; kicker: string; title: string; tone: Tone; cause: string; works: string | null };
  pipe: { l1: "ok" | "off"; l2: "ok" | "off" | "warn" | "bad"; run: boolean; sub: string };
  next: { v: string; s: string; tone: "" | "good" | "bad" | "amber" | "muted" };
  /** The last day anything came in (YYYY-MM-DD): where the list says the connection stopped. */
  cutoff: string | null;
  gapTone: "bad" | "amber";
  /** Past emails can't be read until the person (or the owner) fixes the connection. */
  readBlocked: string | null;
  /** Just reconnected and the first check is running: the band says "Next check: Now" instead of past-email totals. */
  checking?: boolean;
};

const SAFE = "Your purchases so far are safe.";

export function displayFor(sit: Situation, ctx: { now: number; waiting: number; recent: number; bf: BfStatus; errorDetail?: string | null }): Display {
  const { now, waiting, bf } = ctx;
  const att = sit.attempt;
  const ago = att != null ? agoTxt(att, now) : null;
  const cutoff = sit.success != null ? isoLocal(new Date(sit.success)) : null;
  const stoppedAt = cutoff ? ` Nothing came in after ${dshort(cutoff)}.` : "";
  const f = failureFor(sit.errorType);
  const nextDefault = { v: "—", s: "", tone: "muted" as const };
  const common = { cutoff, gapTone: "amber" as const, readBlocked: null as string | null, next: nextDefault };

  switch (sit.key) {
    case "never":
      return {
        ...common, problem: false, tone: "muted", emoji: "📭", pre: "Gmail isn't ", fx: "connected yet", post: ".", cutoff: null,
        pill: { tone: "muted", text: "Not connected", more: "", live: false },
        primary: { label: "Connect Gmail", act: "connect" },
        pop: { title: "Gmail isn't connected", cause: "Nothing is being read yet, so no purchases are coming in on their own.", works: "Everything else works. You can add purchases yourself or upload a statement." },
        lead: { art: "capture-tall", kicker: "Get started", title: "Connect Gmail to start reading", tone: "muted", cause: "Nothing is being read yet. Connect Gmail and your NayaPay emails start turning into purchases.", works: null },
        pipe: { l1: "off", l2: "off", run: false, sub: "No access yet" },
        next: { v: "Not yet", s: "Starts after you connect", tone: "muted" },
        readBlocked: "Connect Gmail first, then older emails can be read.",
      };
    case "connecting": {
      if (sit.checking) {
        return {
          ...common, problem: false, tone: "accent", emoji: "📬", cutoff: null, checking: true,
          pre: "Gmail is reconnected. ", fx: "Checking your inbox now", post: ".",
          pill: { tone: "accent", text: "Checking…", more: "", live: true },
          primary: sit.reading ? { label: "Pause reading", act: "pause" } : { label: "Refresh status", act: "refresh" },
          pop: {
            title: "Gmail is reconnected",
            cause: "We're checking your inbox for NayaPay emails right now. This takes a moment, and this page updates by itself.",
            works: `${SAFE} Nothing else is needed from you.`,
          },
          lead: {
            art: "gmail-capture", kicker: "Reconnected", tone: "accent",
            title: "Checking your inbox now",
            cause: "Gmail accepted the new sign-in. We're reading your NayaPay emails again, and this page updates by itself.",
            works: null,
          },
          pipe: { l1: "ok", l2: "ok", run: true, sub: "Connected · checking" },
          next: { v: "Now", s: "Checking your inbox", tone: "" },
        };
      }
      const paused = bf === "paused", stopped = bf === "error", pausing = bf === "pausing", idle = !sit.reading && !paused && !stopped;
      const pillText = pausing ? "Pausing…" : sit.reading ? "Reading past emails" : paused ? "Reading paused" : stopped ? "Reading stopped" : "Connected";
      return {
        ...common, problem: false, tone: stopped ? "amber" : "accent", emoji: "📬", cutoff: null,
        pre: idle ? "Gmail is connected, " : sit.reading ? "We're " : "Reading is ",
        fx: idle ? "waiting for the first email" : sit.reading ? "reading your past emails" : stopped ? "stopped" : "paused",
        post: ".",
        pill: { tone: stopped ? "amber" : "accent", text: pillText, more: idle ? " · first check pending" : "", live: sit.reading },
        primary: pausing ? { label: "Pausing…", act: "none" } : sit.reading ? { label: "Pause reading", act: "pause" } : idle ? { label: "Read past emails", act: "past" } : { label: "Resume reading", act: "resume" },
        pop: {
          title: idle ? "Gmail is connected" : "Reading your past emails",
          cause: idle ? "The first check runs at the top of the hour. You can also read your past emails now." : "We're going back through your NayaPay emails once, page by page, newest first.",
          works: "You can pause and pick it up later. New emails are checked every hour as usual.",
        },
        lead: {
          art: "gmail-capture", kicker: "First read", tone: stopped ? "amber" : "accent",
          title: idle ? "Your connection is ready" : "Going back through your NayaPay emails",
          cause: idle ? "Nothing has been read yet. The first hourly check will pick up new emails, or you can read your past emails now." : "We read your inbox once, page by page, newest first. Your progress is saved if you leave this page.",
          works: null,
        },
        pipe: { l1: "ok", l2: "ok", run: sit.reading, sub: "Read-only" },
        next: { v: "", s: "", tone: "" },
      };
    }
    case "healthy": {
      const wait = waiting > 0;
      const head = wait
        ? { pre: "Capture is working, but ", fx: `${plural(waiting, "email", "emails")} ${waiting === 1 ? "needs" : "need"} a look`, post: ".", emoji: "🧾", tone: "accent" as const }
        : { pre: "Capture is ", fx: "working", post: ago ? `, last checked ${ago}.` : ".", emoji: "✅", tone: "good" as const };
      const mins = att != null ? Math.ceil((att + 36e5 - now) / 6e4) : null;
      const checked = ago ? `We checked Gmail ${ago}.` : "Your past emails are in.";
      return {
        ...common, problem: false, ...head, cutoff: null,
        pill: { tone: "good", text: "Working", more: ago ? ` · checked ${ago}` : "", live: false },
        primary: wait ? { label: "Review in Transactions", act: "review" } : { label: "Refresh status", act: "refresh" },
        pop: {
          title: "Capture is working",
          cause: wait ? `${checked} ${plural(waiting, "email was", "emails were")} read but held back for a quick look.` : ago ? `${checked} Everything went through.` : checked,
          works: wait ? "Everything else is counted. Held-back emails stay out of your totals until you decide." : "Every hour we look for new NayaPay emails and turn them into purchases.",
        },
        lead: wait
          ? { art: "mascot-receipt", kicker: "A few are waiting", title: `${plural(waiting, "email", "emails")} ${waiting === 1 ? "needs" : "need"} a quick look`, tone: "accent", cause: `${checked} The rest are already counted.`, works: null }
          : { art: "tour-1", kicker: "How it's going", title: "Emails are turning into purchases", tone: "good", cause: `${checked} ${plural(ctx.recent, "email", "emails")} came in over the last ${WINDOW_DAYS} days.`, works: null },
        pipe: { l1: "ok", l2: "ok", run: false, sub: "Read-only" },
        next: mins == null ? { v: "At the top of the hour", s: "Checks every hour", tone: "" } : mins <= 0 ? { v: "Any minute", s: "Checks every hour", tone: "" } : { v: mins >= 60 ? "in 1 h" : `in about ${mins} min`, s: "Checks every hour", tone: "" },
      };
    }
    case "revoked":
      return {
        ...common, problem: true, tone: "bad", emoji: "🔑", pre: f.pre, fx: f.fx, post: f.post, gapTone: "bad",
        pill: { tone: "bad", text: f.pill, more: "", live: false },
        primary: { label: "Reconnect Gmail", act: "reconnect" },
        pop: { title: f.headline, cause: `${f.message}${stoppedAt}`, works: `${SAFE} Transactions already added remain in your account. Reconnecting keeps everything.` },
        lead: { art: "ppl-1", icon: "ic-lock", kicker: "What happened", title: f.headline, tone: "bad", cause: `${f.message}${stoppedAt}`, works: `${SAFE} Transactions already added remain in your account.` },
        pipe: { l1: "ok", l2: "bad", run: false, sub: "Sign-in expired" },
        next: { v: "On hold", s: "Until you sign in", tone: "bad" },
        readBlocked: "Sign in again first, then older emails can be read.",
      };
    case "misconfigured":
      return {
        ...common, problem: true, tone: "amber", emoji: "🛠️", pre: f.pre, fx: f.fx, post: f.post,
        pill: { tone: "amber", text: f.pill, more: "", live: false },
        primary: { label: "Copy details", act: "copy" },
        pop: { title: f.headline, cause: `${f.message}${stoppedAt}`, works: `${SAFE} Gmail stays connected; the app owner has to fix this.` },
        lead: { art: "ppl-1", kicker: "What happened", title: "This one is on our side, not yours", tone: "amber", cause: `${f.message}${stoppedAt}`, works: `${SAFE} Gmail stays connected; the app owner has to fix this.` },
        pipe: { l1: "ok", l2: "warn", run: false, sub: "Waiting on us" },
        next: { v: "On hold", s: "Until we fix it", tone: "amber" },
        readBlocked: "This needs the app owner to fix it first.",
      };
    case "temporary":
      return {
        ...common, problem: true, tone: "amber", emoji: "⛅", pre: f.pre, fx: f.fx, post: f.post,
        pill: { tone: "amber", text: f.pill, more: "", live: false },
        primary: { label: "Refresh status", act: "refresh" },
        pop: { title: f.headline, cause: `${f.message}${ago ? ` Last tried ${ago}.` : ""}${stoppedAt}`, works: `${SAFE} We try again at every hourly check.` },
        lead: { art: "ppl-1", kicker: "What happened", title: f.headline, tone: "amber", cause: `${f.message}${ago ? ` Last tried ${ago}.` : ""}${stoppedAt}`, works: `${SAFE} We try again at every hourly check.` },
        pipe: { l1: "ok", l2: "warn", run: false, sub: sit.errorType === "google_unavailable" || sit.errorType === "network_timeout" ? "Gmail is down" : "Waiting to retry" },
        next: { v: "Retrying", s: "At the next hourly check", tone: "amber" },
      };
    case "stale": {
      const hours = att != null ? Math.round((now - att) / 36e5) : null;
      const span = hours == null ? null : hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`;
      const cause = (att != null ? `The hourly check hasn't run since ${dateOf(att)}, about ${span} ago.` : "The hourly check has not run.") + " Gmail itself may be fine. If it stays like this, the app owner needs to look at the scheduled job on the server.";
      return {
        ...common, problem: true, tone: "amber", emoji: "⏸️", pre: "Capture has ", fx: "stopped checking", post: ".",
        pill: { tone: "amber", text: "Checks stopped", more: "", live: false },
        primary: { label: "Refresh status", act: "refresh" },
        pop: { title: "Checks have stopped", cause, works: `${SAFE} Emails that arrived meanwhile are still in Gmail and get picked up once checks resume.` },
        lead: { art: "ppl-1", kicker: "What happened", title: "The hourly check stopped running", tone: "amber", cause, works: `${SAFE} Emails that arrived meanwhile are still in Gmail and get picked up once checks resume.` },
        pipe: { l1: "ok", l2: "off", run: false, sub: "Not checking" },
        next: { v: "Overdue", s: att != null ? `Last ran ${dateOf(att)}` : "Hasn't run yet", tone: "amber" },
      };
    }
  }
}

/** What "Refresh status" found, in one line. */
export function refreshLine(health: CaptureHealthData, now: number): { ok: boolean; text: string } {
  const at = ms(health.lastAttemptedRun);
  const sit = situationOf(health, { accountStatus: undefined, justConnected: false, bf: "idle", now });
  if (sit.key === "connecting" && sit.checking) return { ok: true, text: "Gmail is reconnected · checking your inbox now" };
  const when = at != null ? `Last check was ${agoTxt(at, now)}` : "No check has run yet";
  if (sit.key === "healthy" && health.runStatus === "success") return { ok: true, text: `${when} · fine` };
  if (sit.key === "never") return { ok: true, text: "Gmail isn't connected yet" };
  if (sit.key === "stale") return { ok: false, text: `${when} · checks have stopped` };
  return { ok: false, text: `${when} · ${failureFor(health.errorType).headline.toLowerCase()}` };
}

/** "ha•••••@gmail.com": enough to recognise the account, not enough to read it out. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const name = email.slice(0, at);
  return `${name.slice(0, Math.min(2, name.length))}•••••${email.slice(at)}`;
}

/* ---------- emails: one per Gmail-sourced purchase row ---------- */
export type Email = {
  id: number;
  row: Transaction;
  date: string;
  subject: string;
  excerpt: string;
  reason: string | null;
  waiting: boolean;
  /** Held back with no amount: the email could not be read. */
  unreadable: boolean;
};
export function toEmail(t: Transaction): Email {
  const p = parseProvenance(t.provenance) as { subject?: string; bodyExcerpt?: string; quarantineReason?: string } | null;
  const waiting = t.reviewStatus === "pending_review";
  return {
    id: t.id,
    row: t,
    date: t.date,
    subject: p?.subject?.trim() || (waiting ? "An email we couldn't read" : "NayaPay email"),
    excerpt: p?.bodyExcerpt ?? "",
    reason: p?.quarantineReason?.trim() || (waiting ? "We couldn't turn this email into a purchase." : null),
    waiting,
    unreadable: waiting && t.amount === 0,
  };
}
export const emailsOf = (rows: Transaction[]): Email[] =>
  rows.filter((t) => live(t) && t.source === "gmail_email").map(toEmail).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

/** Money that came in over the last 7 days through email, and what is held out. */
export function weekFacts(emails: Email[], now: number) {
  const since = daysBefore(now, 6);
  const week = emails.filter((e) => !e.waiting && e.date >= since && !e.row.deletedAt);
  const out = week.filter((e) => e.row.amount < 0).reduce((n, e) => n - e.row.amount, 0);
  return { count: week.length, out };
}
export function heldFacts(emails: Email[]) {
  const held = emails.filter((e) => e.waiting);
  return { count: held.length, known: held.filter((e) => e.row.amount !== 0).reduce((n, e) => n + Math.abs(e.row.amount), 0) };
}

export function matchEmail(e: Email, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const a = Math.abs(e.row.amount) / 100, plain = q.replace(/,/g, "");
  const merchant = e.unreadable ? "" : nameOf(e.row).toLowerCase();
  return e.subject.toLowerCase().includes(q) || merchant.includes(q) || (!e.unreadable && (e.row.category.toLowerCase().includes(q) || (a > 0 && (String(a).includes(plain) || a.toLocaleString("en").includes(q)))));
}

export const longDate = (d: string) => `${dshort(d)} ${d.slice(0, 4)}`;
export const stamp = (d: string) => `${weekday(d).slice(0, 3)} ${dshort(d)}`;
export const artFor = (category: string) => categoryArt(category);

/* ---------- evidence: find the three things in the text ---------- */
export type Kind = "a" | "m" | "d";
export type Seg = { text: string; kind?: Kind };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function amountPattern(cents: number): RegExp | null {
  const r = Math.abs(cents) / 100;
  if (!r) return null;
  const grouped2 = r.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const forms = new Set([grouped2, r.toFixed(2)]);
  if (Number.isInteger(r)) { forms.add(r.toLocaleString("en")); forms.add(String(r)); }
  const alt = [...forms].sort((a, b) => b.length - a.length).map(esc).join("|");
  return new RegExp(`(?<![\\d,.])(?:(?:Rs\\.?|PKR)\\s*)?(?:${alt})(?![\\d]|,\\d)`, "i");
}
export function merchantPattern(name: string): RegExp | null {
  const t = name.trim();
  if (!t) return null;
  return new RegExp(t.split(/\s+/).map(esc).join("\\s+"), "i");
}
export function datePattern(date: string): RegExp | null {
  const y = date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10);
  if (!y || !m || !d || m > 12) return null;
  const long = MONTHS[m - 1], short = long.slice(0, 3), day = `0?${d}(?:st|nd|rd|th)?`;
  const mon = `(?:${long}|${short})\\.?`;
  const mm = String(m).padStart(2, "0"), dd = String(d).padStart(2, "0");
  return new RegExp(`\\b${day}[\\s,-]+${mon},?\\s+${y}\\b|\\b${mon}\\s+${day},?\\s+${y}\\b|\\b0?${d}[/-]0?${m}[/-]${y}\\b|\\b${y}-${mm}-${dd}\\b`, "i");
}

/** Split the text into plain and highlighted pieces; the first match of each kind wins, overlaps are dropped. */
export function highlight(text: string, marks: { kind: Kind; pattern: RegExp | null }[]): { segs: Seg[]; found: Record<Kind, string | null> } {
  const found: Record<Kind, string | null> = { a: null, m: null, d: null };
  const spans: { from: number; to: number; kind: Kind }[] = [];
  for (const { kind, pattern } of marks) {
    const hit = pattern ? pattern.exec(text) : null;
    if (hit && hit[0]) { spans.push({ from: hit.index, to: hit.index + hit[0].length, kind }); found[kind] = hit[0].trim(); }
  }
  spans.sort((x, y) => x.from - y.from);
  const segs: Seg[] = [];
  let at = 0;
  for (const s of spans) {
    if (s.from < at) { found[s.kind] = null; continue; }
    if (s.from > at) segs.push({ text: text.slice(at, s.from) });
    segs.push({ text: text.slice(s.from, s.to), kind: s.kind });
    at = s.to;
  }
  if (at < text.length) segs.push({ text: text.slice(at) });
  return { segs, found };
}

export const KIND_LABEL: Record<Kind, string> = { a: "Amount", m: "Merchant", d: "Date" };

/** Where "Review in Transactions" / "Open in Transactions" goes: the purchase, in its month. */
export const txLink = (e: Pick<Email, "id" | "date">) => `/transactions?id=${e.id}&month=${e.date.slice(0, 7)}`;

/* ---------- "last email read" line ---------- */
/** The newest email the server read. `receivedAt` is when Gmail got it (null for mail captured before that was stored; then `date` is all there is). Amount is in paisa, always positive. */
export type LastEmail = { receivedAt: string | null; date: string; vendor: string; amount: number; kind: "spend" | "income"; transfer?: boolean };

const clock = (d: Date) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "am" : "pm"}`;
/** "today, 1:14 pm", "yesterday, 5:42 pm", "27 Nov, 5:42 pm", in the person's own day. */
export function receivedTxt(at: number, now: number): string {
  const d = new Date(at), day = isoLocal(d);
  const when = day === isoLocal(new Date(now)) ? "today" : day === daysBefore(now, 1) ? "yesterday" : `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
  return `${when}, ${clock(d)}`;
}

/** Direction first, so it can't be misread: "Rs. 2,000 sent to Hamna Batool", "Rs. 2,170 at Foodpanda", "Rs. 2,500 from Sara Malik". */
function emailPhrase(le: LastEmail): string {
  const vendor = maskAccountNumbers(le.vendor), amount = rs(le.amount);
  return le.kind === "income" ? `${amount} from ${vendor}` : le.transfer ? `${amount} sent to ${vendor}` : `${amount} at ${vendor}`;
}
/** "today, 1:14 pm" / "26 Nov, 2:35 pm"; just "26 Nov" for mail captured before arrival times were kept. */
function emailWhen(le: LastEmail, now: number): string {
  const at = ms(le.receivedAt);
  if (at != null) return receivedTxt(at, now);
  const [y, m, d] = le.date.split("-").map(Number);
  return y && m && d ? `${d} ${new Date(y, m - 1, d).toLocaleString("en", { month: "short" })}` : le.date;
}

/** The lines under the band. Every field is optional on the wire, so an older server just yields the plain fallbacks. */
export function lastReadLines(health: CaptureHealthData, now: number): { email: string; checked: string | null; run: string | null } {
  const le = health.lastEmail;
  const email = le && le.vendor ? `Last email read: ${emailPhrase(le)} · ${emailWhen(le, now)}` : "No NayaPay email read yet";
  const att = ms(health.lastAttemptedRun);
  const checked = att != null ? `Last checked Gmail: ${agoTxt(att, now)}` : null;
  const read = (health.lastRunCommitted ?? 0) + (health.lastRunQuarantined ?? 0), needs = health.lastRunQuarantined ?? 0;
  const run = att == null || health.lastRunScanned == null ? null
    : read === 0 ? "Last check found no new emails"
    : `Last check read ${plural(read, "email", "emails")}${needs ? `, ${needs} ${needs === 1 ? "needs" : "need"} you` : ""}`;
  return { email, checked, run };
}
