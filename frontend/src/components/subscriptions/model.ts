import type { Interval, SubscriptionData, SubscriptionInput, SubscriptionRow } from "../../api/subscriptions";
import { iconName, kOf } from "./art";

// Pure helpers for the Subscriptions page (draft S6): dates, money, the 30-day calendar, the
// summary line, the lists, and the optimistic patch applied to the cached data. No React in here.
// "Today" always comes from the server's own day counts (Karachi), never from the browser clock,
// except when no row carries one.

export type Row = SubscriptionRow;
export type Tab = "all" | "trials" | "soon" | "ended";
export type View = "filled" | "disconnected" | "nothing" | "allended" | "scanning" | "error" | "loading";

export const IV: Record<Interval, string> = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" };
export const IVLY: Record<Interval, string> = { weekly: "weekly", monthly: "monthly", quarterly: "quarterly", yearly: "yearly" };
export const IV_LABEL: Record<Interval, string> = { weekly: "Every week", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };
export const INTERVALS: Interval[] = ["weekly", "monthly", "quarterly", "yearly"];
const PER_MONTH: Record<Interval, number> = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
const STEP: Record<Interval, number> = { weekly: 7, monthly: 30, quarterly: 91, yearly: 365 };
/** The server only accepts these trial lengths. */
export const TRIAL_DAYS = [7, 14, 30] as const;

/* ---------- words and money ---------- */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const rs = (cents: number) => `Rs. ${Math.round(Math.abs(cents) / 100).toLocaleString("en")}`;
export const num = (cents: number) => Math.round(cents / 100).toLocaleString("en");
/** Short amount under a calendar tile: 1,100 / 45k. */
export const fmtA = (cents: number) => { const v = cents / 100; return v >= 10000 ? `${+(v / 1000).toFixed(1)}k` : Math.round(v).toLocaleString("en"); };
export const shortName = (n: string) => { const a = n.split(/ — | - /)[0].split(" "); const t = a.slice(0, 2).join(" "); return t.length > 16 ? a[0] : t; };
export const rel = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? `in ${n} days` : `${-n} days ago`);

/* ---------- dates (all UTC date strings, YYYY-MM-DD) ---------- */
const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const diff = (a: string, b: string) => Math.round((+day(b) - +day(a)) / 86400000);
export const addDays = (iso: string, n: number) => { const d = day(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (iso: string, n: number) => {
  const d = day(iso), dom = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dom, last));
  return d.toISOString().slice(0, 10);
};
export const addInt = (iso: string, iv: Interval, k: number) => (iv === "weekly" ? addDays(iso, 7 * k) : addMonths(iso, { monthly: 1, quarterly: 3, yearly: 12 }[iv] * k));
export const wd = (iso: string) => WD[day(iso).getUTCDay()];
export const short = (iso: string) => { const d = day(iso); return `${d.getUTCDate()} ${MONS[d.getUTCMonth()]}`; };
export const mon = (iso: string) => MONS[day(iso).getUTCMonth()];
export const monL = (iso: string) => MONS_LONG[day(iso).getUTCMonth()];
export const wdm = (iso: string) => `${wd(iso).slice(0, 3)} ${short(iso)}`;
export const karachiToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

/** The server's "today", read back from any row's own day counts. */
export function todayOf(rows: Row[]): string {
  for (const s of rows) {
    if (s.nextDueDate && s.daysUntilDue != null) return addDays(s.nextDueDate, -s.daysUntilDue);
    if (s.trialEndsOn && s.daysLeft != null) return addDays(s.trialEndsOn, -s.daysLeft);
  }
  return karachiToday();
}

/* ---------- the data ---------- */
export const allRows = (d: SubscriptionData | undefined | null): Row[] => (d ? [...d.subscriptions, ...d.trials, ...d.ended] : []);
export const activesOf = (d: SubscriptionData) => d.subscriptions.filter((s) => s.status === "active");
export const monthly = (s: Row) => (s.amountCents == null || !s.interval ? 0 : s.amountCents * PER_MONTH[s.interval]);
export const monthlyTotal = (rows: Row[]) => Math.round(rows.reduce((n, s) => n + monthly(s), 0));
export const byDue = (a: Row, b: Row) => (a.daysUntilDue ?? 0) - (b.daysUntilDue ?? 0);

/** The card a set of rows is charged to: the most common label, and how many other cards there are. */
export function cardInfo(d: SubscriptionData): { label: string; others: number; named: boolean } {
  const live = [...d.subscriptions, ...d.trials];
  const rows = live.length ? live : d.ended;
  const count = new Map<string, number>();
  for (const s of rows) if (s.cardLabel) count.set(s.cardLabel, (count.get(s.cardLabel) ?? 0) + 1);
  if (!count.size) return { label: "Your NayaPay card", others: 0, named: false };
  const sorted = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { label: sorted[0][0], others: sorted.length - 1, named: true };
}

/* ---------- lists ---------- */
export const dayKey = (s: Row) => (s.kind === "trial" ? (s.daysLeft == null ? 9999 : s.daysLeft) : (s.daysUntilDue == null ? 9998 : s.daysUntilDue));
export function listFor(tab: Tab, d: SubscriptionData): Row[] {
  const subs = activesOf(d), tr = d.trials;
  const l = tab === "trials" ? tr : tab === "soon" ? [...subs, ...tr].filter((s) => dayKey(s) <= 14) : subs;
  return [...l].sort((a, b) => dayKey(a) - dayKey(b));
}

/* ---------- one subscription ---------- */
export type Rise = { i: number; from: number; to: number; date: string };
export function riseOf(s: Row): Rise | null {
  const h = s.chargeHistory; let r: Rise | null = null;
  for (let i = 1; i < h.length; i++) if (h[i].amountCents > h[i - 1].amountCents) r = { i, from: h[i - 1].amountCents, to: h[i].amountCents, date: h[i].date };
  return r;
}
export const kindLabel = (s: Row) => s.kind === "trial" ? "Free trial" : s.source === "manual" ? "Added by you" : s.source === "authorization" ? "Found from a card authorization" : "Found in your email";
export const ringOf = (s: Row) => {
  const total = s.trialEndsOn && s.authorizedOn ? Math.max(1, diff(s.authorizedOn, s.trialEndsOn)) : 0;
  const left = s.daysLeft;
  const p = left == null || !total ? 0 : Math.max(0.04, Math.min(1, left / total));
  return { left, p: left == null ? 0 : p, soon: left != null && left <= 3 };
};
export function trialLength(s: Row): number | null {
  return s.authorizedOn && s.trialEndsOn ? diff(s.authorizedOn, s.trialEndsOn) : null;
}

/** Amount typed in rupees ("1,200", "Rs. 1200.50"): cents, null when empty, undefined when not a positive amount. */
export function parseAmount(v: string): number | null | undefined {
  const t = v.replace(/rs\.?|[,\s]/gi, "");
  if (!t) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(t)) return undefined;
  const cents = Math.round(Number.parseFloat(t) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined;
}

/* ---------- the 30-day calendar ---------- */
export type Cal = { subs: Row[]; trials: Row[]; late: Row[]; items: Row[]; tr: Row[]; reps: { s: Row; d: number }[] };
export function calendar(subs: Row[], trials: Row[]): Cal {
  const late = subs.filter((s) => s.overdue).sort(byDue);
  const items = subs.filter((s) => s.nextDueDate && s.daysUntilDue != null && s.daysUntilDue >= 0 && s.daysUntilDue <= 30);
  const tr = trials.filter((t) => t.daysLeft != null && t.daysLeft >= 0 && t.daysLeft <= 30);
  const reps: Cal["reps"] = []; // weekly plans come round again inside the window
  subs.filter((s) => s.interval === "weekly" && s.nextDueDate && s.daysUntilDue != null && s.daysUntilDue >= -6)
    .forEach((s) => { for (let d = (s.daysUntilDue as number) + 7; d <= 30; d += 7) if (d >= 0) reps.push({ s, d }); });
  return { subs, trials, late, items, tr, reps };
}
/** Same order on the strip and in the summary: subscriptions before trials, then biggest first. */
export const dayOrder = (list: Row[]) => [...list].sort((a, b) => Number(a.kind === "trial") - Number(b.kind === "trial") || (b.amountCents || 0) - (a.amountCents || 0));

/* ---------- the summary line under the strip ---------- */
export type Run = string | { b: string } | { lt: string } | { wn: string };
export type Part = Run[];
export type Sum = { img: string; k?: string; plain?: boolean; parts: Part[] };
export const sumText = (s: Sum) => s.parts.map((p) => p.map((r) => (typeof r === "string" ? r : "b" in r ? r.b : "lt" in r ? r.lt : r.wn)).join("")).join(" · ");
export const sumKey = (s: Sum) => s.img + JSON.stringify(s.parts);

const onWhen = (d: number, today: string) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `on ${wd(addDays(today, d))}`);
function weekOf(c: Cal) {
  const it = [...c.items.filter((s) => (s.daysUntilDue as number) <= 7).map((s) => ({ s, d: s.daysUntilDue as number })), ...c.reps.filter((x) => x.d <= 7)].sort((a, b) => a.d - b.d);
  return { it, sum: it.reduce((n, x) => n + (x.s.amountCents || 0), 0), unk: it.filter((x) => x.s.amountCents == null).length };
}
export function sumDefault(st: View, c: Cal, today: string, endedMonthly: number): Sum {
  const cal = "ic-cal";
  if (st === "disconnected") return { img: cal, parts: [["Connect Gmail and you'll see what leaves your card here, week by week."]] };
  if (st === "nothing") return { img: cal, parts: [["Scan your email history and every renewal lands here, on its date."]] };
  if (st === "allended") return { img: "mascot-piggy", plain: true, parts: [["Nothing leaves your card. What you ended was about ", { b: rs(endedMonthly) }, " a month, ", { b: rs(endedMonthly * 12) }, " a year."]] };
  if (st === "scanning" && !c.items.length && !c.late.length) return { img: cal, parts: [["Each renewal lands here, on its date, once the scan finishes."]] };
  const w = weekOf(c);
  const up = [...c.subs].filter((s) => s.nextDueDate && s.daysUntilDue != null && s.daysUntilDue >= 0).sort(byDue)[0];
  const parts: Part[] = [];
  parts.push(w.it.length
    ? [{ b: rs(w.sum) }, ` leaves your card in the next 7 days${w.unk ? ` (and ${plural(w.unk, "amount", "amounts")} unknown)` : ""}`]
    : [{ b: "Nothing" }, " leaves your card in the next 7 days"]);
  if (w.it.length) parts.push([`${shortName(w.it[0].s.displayName)} is next, ${onWhen(w.it[0].d, today)}`]);
  else if (up) parts.push([`${shortName(up.displayName)} is next, ${rel(up.daysUntilDue as number)}`]);
  const soonT = [...c.tr].filter((t) => (t.daysLeft as number) <= 3).sort((a, b) => (a.daysLeft as number) - (b.daysLeft as number))[0];
  if (soonT) parts.push([{ wn: `${shortName(soonT.displayName)} trial ends ${(soonT.daysLeft as number) <= 1 ? rel(soonT.daysLeft as number) : onWhen(soonT.daysLeft as number, today)}` }]);
  if (c.late.length) parts.push([{ lt: c.late.length === 1 ? `${shortName(c.late[0].displayName)} is ${plural(-(c.late[0].daysUntilDue as number), "day", "days")} late` : `${c.late.length} renewals are late` }]);
  return { img: cal, parts };
}
/** One renewal (hover / focus on a tile). `rep` is the day offset of a weekly dot. */
export function sumFor(s: Row, rep: number | null, today: string): Sum {
  const am = s.amountCents == null ? null : rs(s.amountCents);
  const n: Run = { b: s.displayName };
  let parts: (Part | null)[];
  if (rep != null) parts = [[{ b: s.displayName }, " again"], [wdm(addDays(today, rep))], [am ? `${am} a week` : "amount unknown"]];
  else if (s.kind === "trial") parts = [[n], [`free trial ends ${s.trialEndsOn ? wdm(s.trialEndsOn) : "on an unknown date"}`], [s.amountCents != null ? `then ${am} a ${s.interval ? IV[s.interval] : "month"}` : "price after the trial unknown"]];
  else {
    const r = riseOf(s);
    parts = [[n],
      s.nextDueDate ? (s.overdue ? [{ lt: `was due ${wdm(s.nextDueDate)} (${plural(-(s.daysUntilDue as number), "day", "days")} late)` }] : [wdm(s.nextDueDate)]) : ["no date set"],
      [am ?? "amount unknown"],
      r ? [`price went up in ${monL(r.date)}`] : null];
  }
  return { img: iconName(s.displayName), k: kOf(s.displayName), parts: parts.filter((p): p is Part => !!p) };
}
/** A whole day (hover / focus on the "+N" button): every renewal and trial on it. */
export function sumDay(key: string, c: Cal, today: string): Sum | null {
  const d = key === "late" ? null : Number(key);
  const list = dayOrder(key === "late" ? [...c.late] : [...c.tr.filter((t) => t.daysLeft === d), ...c.items.filter((s) => s.daysUntilDue === d)]);
  if (!list.length) return null;
  const known = list.filter((s) => s.amountCents != null && s.kind !== "trial");
  const unk = list.filter((s) => s.amountCents == null && s.kind !== "trial").length;
  const tri = list.filter((s) => s.kind === "trial").length;
  const names = list.slice(0, 2).map((s) => shortName(s.displayName)).join(", ") + (list.length > 2 ? ` and ${list.length - 2} more` : "");
  const head: Part = key === "late" ? [{ lt: `${plural(list.length, "renewal", "renewals")} late` }] : [{ b: wdm(addDays(today, d as number)) }];
  const count = key === "late" ? "" : plural(list.length - tri, "renewal", "renewals") + (tri ? ` and ${tri === 1 ? "1 trial ending" : `${tri} trials ending`}` : "");
  const money: Part | null = known.length ? ["about ", { b: rs(known.reduce((n, s) => n + (s.amountCents as number), 0)) }, unk ? ` (${plural(unk, "amount", "amounts")} unknown)` : ""] : null;
  const parts = [head, count ? [count] : null, money, [names]].filter((p): p is Part => !!p);
  return { img: "ic-cal", parts };
}

/* ---------- the optimistic patch ---------- */
/** What the cached list looks like once the server accepts `input` for row `id`. Mirrors the draft's actions. */
export function patchData(d: SubscriptionData, id: number, input: SubscriptionInput, today: string): SubscriptionData {
  const from = (["subscriptions", "trials", "ended"] as const).find((k) => d[k].some((s) => s.id === id));
  if (!from) return d;
  const idx = d[from].findIndex((s) => s.id === id);
  let r: Row = { ...d[from][idx] };
  if (input.name !== undefined) r.displayName = input.name;
  if (input.amountCents !== undefined) r.amountCents = input.amountCents;
  if (input.interval !== undefined) r.interval = input.interval;
  if (input.nextDueDate !== undefined) r.nextDueDate = input.nextDueDate;
  if (input.trialEndsOn !== undefined) r.trialEndsOn = input.trialEndsOn;
  if (input.trialDays !== undefined && r.authorizedOn) r.trialEndsOn = addDays(r.authorizedOn, input.trialDays);
  if (input.kind === "subscription" && r.kind === "trial") {
    r = { ...r, kind: "subscription", convertedFromTrial: 1, nextDueDate: r.trialEndsOn || addDays(today, 30), interval: r.interval || "monthly" };
  }
  if (input.status === "dismissed") r.status = "dismissed";
  if (input.status === "active") {
    r.status = r.kind === "trial" ? "watching" : "active";
    if (r.kind === "subscription" && !r.nextDueDate && r.lastChargedOn && r.interval) {
      let n = addDays(r.lastChargedOn, STEP[r.interval]);
      while (diff(today, n) < 0) n = addDays(n, STEP[r.interval]);
      r.nextDueDate = n;
    }
  }
  r.daysUntilDue = r.nextDueDate ? diff(today, r.nextDueDate) : null;
  r.overdue = r.status === "active" && r.daysUntilDue != null && r.daysUntilDue < 0;
  r.daysLeft = r.trialEndsOn ? diff(today, r.trialEndsOn) : null;

  const next = { ...d, subscriptions: [...d.subscriptions], trials: [...d.trials], ended: [...d.ended] };
  next[from].splice(idx, 1);
  const to = r.status === "dismissed" || r.status === "ended" ? "ended" : r.kind === "trial" ? "trials" : "subscriptions";
  if (to === from) next[to].splice(idx, 0, r);
  else if (to === "ended") next.ended.unshift(r);
  else next[to].push(r);
  return next;
}
export const removeRow = (d: SubscriptionData, id: number): SubscriptionData => ({
  ...d, subscriptions: d.subscriptions.filter((s) => s.id !== id), trials: d.trials.filter((s) => s.id !== id), ended: d.ended.filter((s) => s.id !== id),
});
