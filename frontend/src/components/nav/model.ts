import type { GmailStatus } from "../../api/account";
import type { PipeState } from "../PipeLink";
import type { Bill } from "../../types/transaction";
import { agoTxt, isoLocal, ms, type CaptureHealthData, type StateKey, situationOf } from "../capture/model";
import { dshort, weekday } from "../transactions/model";

// Pure helpers behind the navigation: the groups, the counts, the next bill and the capture row.
// No React in here, so each rule can be tested on its own.

export type NavId = "dashboard" | "transactions" | "categories" | "budgets" | "bills" | "subscriptions" | "dedup" | "capture";
export type NavItem = { id: NavId; to: string; label: string; tile: string };
export type NavGroup = { id: string; heading: string; items: NavItem[] };

// Tile art follows the round-2 legend (design/dashboard-drafts/navbar/round2.html).
const ITEM = (id: NavId, to: string, label: string, tile: string): NavItem => ({ id, to, label, tile });
export const NAV_GROUPS: NavGroup[] = [
  { id: "money", heading: "Money", items: [ITEM("dashboard", "/", "Dashboard", "pace-ring"), ITEM("transactions", "/transactions", "Transactions", "ic-wallet"), ITEM("categories", "/categories", "Categories", "categories"), ITEM("budgets", "/budgets", "Budgets", "budget-progress")] },
  { id: "coming", heading: "Coming up", items: [ITEM("bills", "/bills", "Bills", "bills-due"), ITEM("subscriptions", "/subscriptions", "Subscriptions", "ic-cal")] },
  { id: "right", heading: "Keep it right", items: [ITEM("dedup", "/dedup-review", "Dedup Review", "ic-cloud"), ITEM("capture", "/capture-health", "Capture Health", "ic-inbox")] },
];
/** The four tiles on the phone's bottom bar; everything else lives under More. */
export const MOBILE_TABS: NavId[] = ["dashboard", "transactions", "budgets", "bills"];
export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
export const navItem = (id: NavId): NavItem => NAV_ITEMS.find((i) => i.id === id)!;

/** "7", or "99+" above 99. */
export const formatCount = (n: number) => (n > 99 ? "99+" : String(n));

/* ---------- next bill ---------- */
export type NextBill = { vendor: string; date: string; amountCents: number; days: number; when: string };

const utcDay = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const daysBetween = (from: string, to: string) => Math.round((utcDay(to) - utcDay(from)) / 864e5);
/** "today", "tomorrow", or "Tue 2 Dec". */
export function billWhen(date: string, days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return `${weekday(date).slice(0, 3)} ${dshort(date)}`;
}
/** The earliest bill due today or later; null when there is none. */
export function nextBill(bills: Bill[] | undefined, today: string): NextBill | null {
  let best: Bill | null = null;
  for (const b of bills ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(b.nextDueDate) || b.nextDueDate < today) continue;
    if (!best || b.nextDueDate < best.nextDueDate) best = b;
  }
  if (!best) return null;
  const date = best.nextDueDate.slice(0, 10);
  const days = daysBetween(today, date);
  return { vendor: best.vendor, date, amountCents: best.expectedAmount, days, when: billWhen(date, days) };
}
/** Chip in the grown bill card. */
export const dueChip = (days: number) => (days <= 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${days} days`);
/** A bill due within three days earns a small dot on Bills. */
export const billSoon = (bill: NextBill | null) => !!bill && bill.days <= 3;

/* ---------- capture ---------- */
export type CaptureRow = {
  key: StateKey;
  tone: "ok" | "warn" | "quiet";
  title: string;
  /** The short tail of the one-line row, e.g. "4 min ago". */
  line: string;
  /** The sentence in the grown or full card. */
  detail: string;
  /** Show the "Sign in to Gmail" action. */
  reconnect: boolean;
  /** Sign in again / app setup problem: the red dot on Capture Health. */
  attention: boolean;
  /** Problem states show the full card all the time. */
  full: boolean;
  /** Never connected: the row invites a connection instead of reporting one. */
  connect: boolean;
  /** The NayaPay > Gmail connector in the capture card. */
  pipe: { state: PipeState; run: boolean };
};

export function captureRow(health: CaptureHealthData, accountStatus: GmailStatus | undefined, now: number): CaptureRow {
  const sit = situationOf(health, { accountStatus, justConnected: false, bf: "idle", now });
  const last = sit.attempt ?? sit.success ?? ms(health.lastSuccessfulRun);
  const ago = last == null ? null : agoTxt(last, now);
  const pipeState: PipeState = sit.key === "never" ? "off" : sit.key === "revoked" ? "bad" : sit.key === "misconfigured" || sit.key === "temporary" ? "warn" : sit.key === "stale" ? "off" : "ok";
  const base = { key: sit.key, reconnect: false, attention: false, full: false, connect: false, pipe: { state: pipeState, run: sit.key === "connecting" && !!sit.checking } };
  switch (sit.key) {
    case "healthy":
      return { ...base, tone: "ok", title: "Capture working", line: ago ?? "", detail: ago ? `Last check ${ago}` : "Checking your inbox every hour." };
    case "connecting":
      if (sit.checking) return { ...base, tone: "quiet", title: "Checking Gmail", line: "right now", detail: "Gmail is reconnected. Checking your inbox now." };
      return { ...base, tone: "quiet", title: "Capture starting", line: "first check soon", detail: "Gmail is connected. The first check runs within the hour." };
    case "never":
      return { ...base, tone: "quiet", title: "Connect Gmail", line: "to capture purchases", detail: "Connect Gmail so NayaSpend can capture purchases from your NayaPay emails.", connect: true };
    case "temporary":
      return { ...base, tone: "quiet", title: "Gmail is down", line: "retrying", detail: "Gmail is not answering right now. We try again at the next hourly check." };
    case "revoked":
      return { ...base, tone: "warn", title: "Sign in again", line: ago ? `checks paused ${ago}` : "checks paused", detail: "Gmail needs you to sign in again. Checks are paused until you do.", reconnect: true, attention: true, full: true };
    case "misconfigured":
      return { ...base, tone: "warn", title: "App setup problem", line: "on our side", detail: "NayaSpend's Google connection needs fixing on our side. There is nothing to do on your end.", attention: true, full: true };
    case "stale":
      return { ...base, tone: "warn", title: "Checks stopped", line: ago ? `last check ${ago}` : "no check yet", detail: "No check has run lately. Open Capture Health to see why.", full: true };
  }
}

export const today = (now: number) => isoLocal(new Date(now));
