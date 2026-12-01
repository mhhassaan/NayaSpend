import type { Bill, Transaction } from "../../types/transaction";
import { counted, nameOf } from "../transactions/model";

// Pure helpers for the Bills page (draft L4 "Calm calendar"): dates, how often a bill repeats, what is due when,
// "looks paid" suggestions and the plain sentences. No React in here. Every date is YYYY-MM-DD, worked out in UTC so
// nothing shifts with the time zone; "today" is the device's own calendar day.

/* ---------- money ---------- */
const grouped = (n: number, dp: number) => n.toLocaleString("en", { minimumFractionDigits: dp, maximumFractionDigits: dp });
/** "Rs. 8,412", or "Rs. 8,412.50" when there are paisa. Amounts never shorten. */
export const rs = (cents: number) => `Rs. ${grouped(Math.abs(cents) / 100, Math.abs(cents) % 100 ? 2 : 0)}`;
/** The number alone, for an input: "8,412". */
export const numText = (cents: number) => grouped(cents / 100, cents % 100 ? 2 : 0);
export function parseAmount(text: string): number {
  const n = Number(text.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : NaN;
}

/* ---------- dates ---------- */
const U = (s: string) => Date.parse(`${s}T00:00:00Z`);
const pad = (n: number) => String(n).padStart(2, "0");
export const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
export const dim = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const parts = (s: string) => ({ y: +s.slice(0, 4), m: +s.slice(5, 7) - 1, d: +s.slice(8, 10) });
export const addDays = (s: string, n: number) => new Date(U(s) + n * 86400000).toISOString().slice(0, 10);
export const diff = (a: string, b: string) => Math.round((U(a) - U(b)) / 86400000);
export const shiftMonth = (y: number, m: number, n: number) => { const t = y * 12 + m + n; return { y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 }; };
export const addMonths = (s: string, n: number) => {
  const p = parts(s), t = shiftMonth(p.y, p.m, n);
  return iso(t.y, t.m, Math.min(p.d, dim(t.y, t.m)));
};
export const todayIso = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
export const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const monthName = (m: number) => MONTHS[((m % 12) + 12) % 12];
export const monthLabel = (y: number, m: number) => `${MONTHS[m]} ${y}`;
/** "8 Dec", with a no-break space so a date never splits across lines. */
export const short = (s: string) => { const p = parts(s); return `${p.d}\u00a0${MONTHS[p.m].slice(0, 3)}`; };
export const dow = (s: string) => DOW[new Date(U(s)).getUTCDay()];
export const long = (s: string) => `${dow(s)} ${short(s)}`;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const days = (n: number) => plural(n, "day", "days");
export const ord = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`;
/** "today", "in 3 days", "2 days ago". */
export function rel(s: string, today: string): string {
  const n = diff(s, today);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  if (n > 0) return n < 60 ? `in ${n} days` : `in ${Math.round(n / 30)} months`;
  return `${-n} days ago`;
}

/* ---------- reading "how often" ---------- */
export type Step = { m: number } | { d: number };
/** Months or days between repeats, or null when the free text can't be read (then only the saved date is shown). */
export function step(text: string): Step | null {
  const s = String(text || "").toLowerCase();
  let k: RegExpMatchArray | null;
  if (/year|annual/.test(s)) return { m: 12 };
  if (/quarter/.test(s)) return { m: 3 };
  if ((k = s.match(/(\d+)\s*month/))) return +k[1] > 0 ? { m: +k[1] } : null;
  if ((k = s.match(/(\d+)\s*week/))) return +k[1] > 0 ? { d: 7 * +k[1] } : null;
  if (/week/.test(s)) return { d: 7 };
  if (/fortnight/.test(s)) return { d: 14 };
  if (/month/.test(s)) return { m: 1 };
  return null;
}
export const plus = (s: string, st: Step, n = 1) => ("m" in st ? addMonths(s, st.m * n) : addDays(s, st.d * n));
export function intervalLabel(text: string): string {
  const st = step(text);
  if (!st) return text;
  if ("m" in st) return st.m === 1 ? "Every month" : st.m === 12 ? "Every year" : `Every ${st.m} months`;
  return st.d === 7 ? "Every week" : `Every ${st.d / 7} weeks`;
}
export type Kind4 = "monthly" | "quarterly" | "yearly" | "weekly" | "other";
export const INTERVAL_TEXT: Record<Exclude<Kind4, "other">, string> = { monthly: "monthly", quarterly: "every 3 months", yearly: "yearly", weekly: "weekly" };
export const INTERVAL_SEG: [Kind4, string][] = [["monthly", "Monthly"], ["quarterly", "Every 3 months"], ["yearly", "Yearly"], ["weekly", "Weekly"], ["other", "Other…"]];
export function kindOf(text: string): Kind4 {
  const st = step(text);
  if (!st) return "other";
  if ("m" in st) return st.m === 1 ? "monthly" : st.m === 3 ? "quarterly" : st.m === 12 ? "yearly" : "other";
  return st.d === 7 ? "weekly" : "other";
}

/* ---------- vendor names ---------- */
const STOP = /^(bill|fees|limited|company|premium|plan|electric|supply|karachi|general|insurance|payment|online|rent|home)$/;
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !STOP.test(w));
/** Do these two names point at the same payee? Loose on purpose; it only ever drives a suggestion. */
export function same(a: string, b: string): boolean {
  const fa = flat(a), fb = flat(b);
  if (fa.length >= 4 && fb.length >= 4 && (fa.includes(fb) || fb.includes(fa))) return true;
  const wb = words(b);
  return words(a).some((w) => wb.includes(w));
}

/* ---------- what the page knows ---------- */
export type Marks = Record<number, { for: string; on: string }>;
export type Ctx = {
  today: string;
  /** Bills marked paid on this page, kept until it is reloaded (the server only stores the new date). */
  marks: Marks;
  /** Each bill's captured payments, newest first. */
  history: Map<number, Transaction[]>;
  /** False until the payments have loaded, so "nothing captured yet" is never said too early. */
  ready: boolean;
};
export type Kind = "paid" | "overdue" | "due";
export type Item = { bill: Bill; date: string; kind: Kind; projected: boolean; paidOn?: string | null; inferred?: boolean };

/** Money that went out and counts, the only rows that can pay a bill. */
export const outgoing = (rows: Transaction[]) => rows.filter((t) => counted(t) && t.amount < 0);
export function buildHistory(bills: Bill[], rows: Transaction[] | undefined): Map<number, Transaction[]> {
  const out = new Map<number, Transaction[]>();
  const spent = rows ? outgoing(rows) : [];
  for (const b of bills) {
    out.set(b.id, spent.filter((t) => same(nameOf(t), b.vendor)).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : y.id - x.id)));
  }
  return out;
}
export const amountOf = (t: Transaction) => -t.amount;

export type Looks = { tx: Transaction; amount: number; delta: number };
/** "Looks paid": a captured payment to this vendor within 7 days of the date we are waiting for. A suggestion only. */
export function looksPaid(b: Bill, ctx: Ctx): Looks | null {
  const hit = (ctx.history.get(b.id) ?? []).filter((t) => Math.abs(diff(t.date, b.nextDueDate)) <= 7 && t.date <= ctx.today);
  if (!hit.length) return null;
  hit.sort((x, y) => Math.abs(diff(x.date, b.nextDueDate)) - Math.abs(diff(y.date, b.nextDueDate)));
  const tx = hit[0];
  return { tx, amount: amountOf(tx), delta: amountOf(tx) - b.expectedAmount };
}

/** Paid this month: marked on this page, or the date has moved on to next month and a captured payment sits at the date before. */
export function paidInfo(b: Bill, ctx: Ctx): { date: string; on: string | null; inferred: boolean } | null {
  const mk = ctx.marks[b.id];
  if (mk) return { date: mk.for, on: mk.on, inferred: false };
  const st = step(b.expectedInterval);
  if (!st || !("m" in st)) return null;
  const prev = plus(b.nextDueDate, st, -1), p = parts(prev), t = parts(ctx.today);
  if (p.y !== t.y || p.m !== t.m || prev > ctx.today || b.nextDueDate <= iso(t.y, t.m, dim(t.y, t.m))) return null;
  const seen = (ctx.history.get(b.id) ?? []).find((x) => Math.abs(diff(x.date, prev)) <= 7 && x.date <= ctx.today);
  return seen ? { date: prev, on: seen.date, inferred: true } : null;
}

/** Repeats are worked out up to three months ahead, no further. */
export const horizon = (today: string) => { const p = parts(today), e = shiftMonth(p.y, p.m, 3); return iso(e.y, e.m, dim(e.y, e.m)); };
export const MAX_AHEAD = 6;

export function occurrences(b: Bill, from: string, to: string, today: string): { date: string; projected: boolean }[] {
  const out: { date: string; projected: boolean }[] = [];
  if (b.nextDueDate >= from && b.nextDueDate <= to) out.push({ date: b.nextDueDate, projected: false });
  const st = step(b.expectedInterval);
  if (!st) return out;
  const hz = horizon(today);
  let d = b.nextDueDate;
  for (let g = 0; g < 80; g++) {
    d = plus(d, st);
    if (d > to || d > hz) break;
    if (d >= from && d >= today) out.push({ date: d, projected: true });
  }
  return out;
}

const byDate = (a: Item, b: Item) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.bill.vendor.localeCompare(b.bill.vendor));

/** Everything for one month. The current month also carries older bills whose date has passed. */
export function monthItems(bills: Bill[], y: number, m: number, ctx: Ctx): Item[] {
  const t = parts(ctx.today), cur = y === t.y && m === t.m;
  const first = iso(y, m, 1), last = iso(y, m, dim(y, m)), items: Item[] = [];
  for (const b of bills) {
    if (cur) {
      const pi = paidInfo(b, ctx);
      if (pi) items.push({ bill: b, date: pi.date, kind: "paid", projected: false, paidOn: pi.on, inferred: pi.inferred });
    }
    for (const o of occurrences(b, cur ? "0000-01-01" : first, last, ctx.today)) {
      items.push({ bill: b, date: o.date, projected: o.projected, kind: !o.projected && o.date < ctx.today ? "overdue" : "due" });
    }
  }
  return items.sort(byDate);
}

/** The next `n` days from today (today included), with every bill already past its date at the top. */
export function windowItems(bills: Bill[], n: number, ctx: Ctx): Item[] {
  const to = addDays(ctx.today, n - 1), out: Item[] = [];
  for (const b of bills) {
    for (const o of occurrences(b, ctx.today, to, ctx.today)) out.push({ bill: b, date: o.date, projected: o.projected, kind: "due" });
    if (b.nextDueDate < ctx.today) out.push({ bill: b, date: b.nextDueDate, projected: false, kind: "overdue" });
  }
  return out.sort(byDate);
}

export function sum(items: Item[]) {
  const r = { paid: 0, toPay: 0, overdue: 0, paidN: 0, toPayN: 0, overdueN: 0, total: 0 };
  for (const i of items) {
    const a = i.bill.expectedAmount;
    if (i.kind === "paid") { r.paid += a; r.paidN++; } else { r.toPay += a; r.toPayN++; if (i.kind === "overdue") { r.overdue += a; r.overdueN++; } }
  }
  r.total = r.paid + r.toPay;
  return r;
}

/** Mark as paid moves the saved date to the next one. A bill that was very late jumps to the first date still ahead. */
export function nextAfterPay(b: Bill, today: string): string | null {
  const st = step(b.expectedInterval);
  if (!st) return null;
  let next = plus(b.nextDueDate, st);
  for (let g = 0; g < 60 && next < addDays(today, -3); g++) next = plus(next, st);
  return next;
}

/* ---------- words ---------- */
export const deltaText = (d: number) => (d === 0 ? "the usual amount" : d > 0 ? `${rs(d)} more than usual` : `${rs(-d)} less than usual`);
/** The card under the calendar already names the bill, so it only needs the payment. */
export const looksShort = (l: Looks) => `${rs(l.amount)} paid on ${short(l.tx.date)}${l.delta ? ` · ${deltaText(l.delta)}` : ""}`;
export const looksText = (l: Looks) => `We saw ${rs(l.amount)} to ${nameOf(l.tx)} on ${short(l.tx.date)}${l.delta ? ` · ${deltaText(l.delta)}` : ""}`;
export function reminderText(b: Bill, today: string): string {
  if (b.lastReminderSentForDueDate === b.nextDueDate) return `We emailed you a reminder for the ${short(b.nextDueDate)} date.`;
  if (b.nextDueDate < today) return "No reminder was sent for this date.";
  return "We email you up to 3 days before it’s due.";
}
/** The quiet line under a bill's name in the list. */
export function subText(it: Item, today: string): string {
  const b = it.bill;
  if (it.kind === "paid") return it.paidOn ? `Paid ${short(it.paidOn)} · next due ${short(b.nextDueDate)}` : `Paid · next due ${short(b.nextDueDate)}`;
  if (it.kind === "overdue") return `${days(-diff(it.date, today))} past the date · paid already?`;
  if (it.projected) return `Expected · ${intervalLabel(b.expectedInterval).toLowerCase()}`;
  return intervalLabel(b.expectedInterval);
}

export type Tone = "good" | "amber" | "accent" | "muted";
/** A bill's own status is about its next date. "Paid" only right after it was marked on this page; the month's paid rows are a separate, inferred thing. */
export const markedInfo = (b: Bill, ctx: Ctx) => (ctx.marks[b.id] ? paidInfo(b, ctx) : null);
export function statusOf(b: Bill, ctx: Ctx): { word: string; tone: Tone; kind: Kind } {
  if (markedInfo(b, ctx)) return { word: "Paid", tone: "good", kind: "paid" };
  const n = diff(b.nextDueDate, ctx.today);
  if (n < 0) return { word: "Past the date", tone: "amber", kind: "overdue" };
  return { word: rel(b.nextDueDate, ctx.today), tone: n <= 3 ? "accent" : "muted", kind: "due" };
}

/* ---------- first run: bills worth adding, read from repeating payments ---------- */
export type Suggestion = { vendor: string; amount: number; day: number; around: string; nextDueDate: string };
export const QUICK = ["Electricity", "Gas", "Internet", "Mobile", "Rent", "Water", "School fees"];
/** The next date a day-of-month falls on, today included. */
export function nextDayOfMonth(day: number, from: string): string {
  const p = parts(from);
  let c = iso(p.y, p.m, Math.min(day, dim(p.y, p.m)));
  if (c < from) { const n = shiftMonth(p.y, p.m, 1); c = iso(n.y, n.m, Math.min(day, dim(n.y, n.m))); }
  return c;
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2); };
/** Payees paid in at least three of the last four months for a similar amount, around the same day. */
export function suggest(rows: Transaction[] | undefined, bills: Bill[], today: string): Suggestion[] {
  if (!rows) return [];
  const p = parts(today), recent = new Set([0, 1, 2, 3].map((k) => { const s = shiftMonth(p.y, p.m, -k); return `${s.y}-${pad(s.m + 1)}`; }));
  const groups = new Map<string, Transaction[]>();
  for (const t of outgoing(rows)) {
    if (!recent.has(t.date.slice(0, 7))) continue;
    const key = flat(t.vendorNormalized || nameOf(t));
    if (key.length < 3) continue;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: Suggestion[] = [];
  for (const g of groups.values()) {
    const months = new Set(g.map((t) => t.date.slice(0, 7)));
    if (months.size < 3 || g.length > months.size * 2) continue;
    const amts = g.map(amountOf), mid = median(amts), spread = (Math.max(...amts) - Math.min(...amts)) / mid;
    const dayList = g.map((t) => +t.date.slice(8, 10)), day = median(dayList);
    if (spread > 0.4 || Math.max(...dayList) - Math.min(...dayList) > 8) continue;
    const vendor = nameOf(g.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0]);
    if (bills.some((b) => same(vendor, b.vendor))) continue;
    out.push({ vendor, amount: mid, day, around: `around the ${ord(day)}`, nextDueDate: nextDayOfMonth(day, today) });
  }
  return out.sort((a, b) => b.amount - a.amount).slice(0, 4);
}

/* ---------- art by vendor (the landing set; never the piggy) ---------- */
export function artFor(vendor: string): string {
  const s = vendor.toLowerCase();
  if (/electric|k-el|\bke\b|wapda|lesco|power|k\.e|gas|ssgc|sngpl|sui|water|kwsc|tanker/.test(s)) return "utilities";
  if (/net|wifi|fiber|nayatel|stormfiber|ptcl|cable|broadband/.test(s)) return "ic-wifi";
  if (/jazz|zong|ufone|telenor|mobile|phone|\bsim\b|postpaid/.test(s)) return "ic-phone";
  if (/netflix|spotify|stream|\btv\b/.test(s)) return "ic-stream";
  if (/gym|fitness/.test(s)) return "ic-gym";
  if (/rent|landlord|maintenance|society|plot|installment|instalment|loan|emi/.test(s)) return "ic-wallet";
  if (/school|tuition|tutor|fees|academy|college/.test(s)) return "ic-cal";
  if (/insur|life|takaful|premium/.test(s)) return "ic-lock";
  return "bills-due";
}
