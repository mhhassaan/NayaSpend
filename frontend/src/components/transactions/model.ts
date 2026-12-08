import { CANONICAL_CATEGORIES } from "../../../../shared/categories";
import type { Budget, Transaction } from "../../types/transaction";
import { maskAccountNumbers } from "../../utils/mask";
import { firstName, helloFor, type Greeting } from "../dashboard/greetingText";
import { monthName, monthlyBudgets } from "../dashboard/model";
import { customNames, lookOf } from "../categories/registry";

// Pure helpers for the Transactions page (T5 "Split + context"). No React in here.

/* ---------- what a row is ---------- */
export const live = (t: Transaction) => !t.deletedAt && t.dedupResolution !== "discarded";
export const needsReview = (t: Transaction) => t.reviewStatus === "pending_review";
export const isDup = (t: Transaction) => t.dedupResolution === "pending";
export const flagged = (t: Transaction) => needsReview(t) || isDup(t);
// Counted rows are in the totals. Rows waiting on a decision (review, possible duplicate) are shown but held out.
export const counted = (t: Transaction) => live(t) && t.reviewStatus === "committed" && !isDup(t);
export const monthOf = (t: Transaction) => t.date.slice(0, 7);
// Within a day: the real time when known (timed rows before untimed ones), then save order.
const timeOf = (t: Transaction) => t.occurredAt ?? "";
export const byNewest = (a: Transaction, b: Transaction) => b.date.localeCompare(a.date) || timeOf(b).localeCompare(timeOf(a)) || b.id - a.id;
export const byOldest = (a: Transaction, b: Transaction) => -byNewest(a, b);

// Statement descriptions can carry account numbers: masked everywhere this page shows a name.
export const nameOf = (t: Transaction) => (t.source === "statement_import" ? maskAccountNumbers(t.vendorRaw) : t.vendorRaw);

/** The mailbox the emails were read from: the connected Gmail address, else the sign-in email (a Google sign-in is usually the same inbox). */
export function mailboxOf(user: { email: string; gmailAddress?: string | null } | null | undefined): string | undefined {
  return user?.gmailAddress || user?.email || undefined;
}

/**
 * The original email in Gmail. Only the message id and the account's address go to Google; opening it needs that
 * Google sign-in, so nobody else can read it. authuser picks the right inbox when several Google accounts are signed in.
 */
export function gmailLink(messageId: string, email?: string | null): string {
  const who = email ? `?authuser=${encodeURIComponent(email)}` : "";
  return `https://mail.google.com/mail/u/${who}#all/${encodeURIComponent(messageId)}`;
}

export const SOURCE_LABEL: Record<Transaction["source"], string> = {
  gmail_email: "NayaPay email",
  statement_import: "Statement",
  manual_missed: "Typed by you",
};

type Provenance = { quarantineReason?: string; subject?: string; bodyExcerpt?: string; fileRef?: string; rowIndex?: number; kind?: string };
export function parseProvenance(raw: string): Provenance | null {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Provenance) : null;
  } catch {
    return null;
  }
}

/* ---------- money and dates ---------- */
const grouped = (n: number, dp: number) => n.toLocaleString("en", { minimumFractionDigits: dp, maximumFractionDigits: dp });
/** "Rs. 1,250" or "Rs. 1,250.50": whole rupees unless there are paisa. */
export const rs = (cents: number) => `Rs. ${grouped(Math.abs(cents) / 100, Math.abs(cents) % 100 ? 2 : 0)}`;
/** Whole rupees, for sentences and totals. */
export const rsWhole = (cents: number) => `Rs. ${Math.round(Math.abs(cents) / 100).toLocaleString("en")}`;
/** The typographic minus, so "−Rs. 1,299" never reads as a hyphen. */
export const MINUS = "−";
export type Dir = "in" | "out" | "nil";
export const dirOf = (cents: number): Dir => (cents > 0 ? "in" : cents < 0 ? "out" : "nil");
/** Money out is "−Rs. 1,299", money in "+Rs. 9,999", no amount stays "No amount". */
export const signed = (cents: number) => (cents === 0 ? "No amount" : `${cents > 0 ? "+" : MINUS}${rs(cents)}`);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const utc = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)));
export const weekday = (d: string) => WEEKDAYS[utc(d).getUTCDay()];
export const dshort = (d: string) => `${+d.slice(8, 10)} ${monthName(d.slice(0, 7), true)}`;
export const monthYear = (ym: string) => `${monthName(ym)} ${ym.slice(0, 4)}`;
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function dayLabel(date: string): string {
  const now = new Date();
  if (date === isoLocal(now)) return "Today";
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (date === isoLocal(y)) return "Yesterday";
  return `${weekday(date).slice(0, 3)} ${dshort(date)}`;
}
export const absMonth = (ym: string) => +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1);
export const validMonth = (v: string | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export const sumOut = (rows: Transaction[]) => rows.filter((t) => counted(t) && t.amount < 0).reduce((n, t) => n - t.amount, 0);
export const sumIn = (rows: Transaction[]) => rows.filter((t) => counted(t) && t.amount > 0).reduce((n, t) => n + t.amount, 0);
/** A day's (or a list's) quiet total: money out as "−Rs. 4,569", or "+Rs. 900" when only money came in. Nothing otherwise. */
export function dayTotal(rows: Transaction[]): { text: string; dir: "in" | "out" } | null {
  const out = sumOut(rows), inn = sumIn(rows);
  return out ? { text: `${MINUS}${rsWhole(out)}`, dir: "out" } : inn ? { text: `+${rsWhole(inn)}`, dir: "in" } : null;
}

export function spendByMonth(rows: Transaction[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of rows) if (counted(t) && t.amount < 0) out[monthOf(t)] = (out[monthOf(t)] ?? 0) - t.amount;
  return out;
}

/* ---------- categories ---------- */
/** The built-ins, then the user's own (oldest first), then any older free-text category found in the data. */
export function categoryList(all: Transaction[]): string[] {
  const own = customNames();
  const known = new Set([...CANONICAL_CATEGORIES, ...own].map((c) => c.toLowerCase()));
  const extra = [...new Set(all.map((t) => t.category))].filter((c) => c && !known.has(c.toLowerCase())).sort((a, b) => a.localeCompare(b));
  return [...CANONICAL_CATEGORIES, ...own, ...extra];
}
/** The category's colour as a CSS variable. Built-ins and custom categories have their own; older free text keeps its name-based colour. */
export const catVar = (category: string): string => `var(--nd-${lookOf(category).color})`;

/* ---------- the header sentence ---------- */
export function sentence(hour: number, displayName: string | null | undefined, say: { pre: string; fx: string; post: string; emoji: string }): Greeting {
  const { lead, question } = helloFor(hour);
  const name = firstName(displayName);
  return { hello: `${lead}${name ? `, ${name}` : ""}${question ? "?" : "."}`, name, tone: "accent", ...say };
}

/* ---------- search tokens ---------- */
export type Token = { id: string; label: string; kind: "cat" | "flag"; test: (t: Transaction) => boolean };

const catToken = (c: string): Token => ({ id: `cat:${c}`, label: `Category: ${c}`, kind: "cat", test: (t) => t.category === c });
const over = (rupees: number): Token => ({ id: `over:${rupees}`, label: `Over Rs. ${rupees.toLocaleString("en")}`, kind: "flag", test: (t) => t.amount < 0 && -t.amount > rupees * 100 });
export const REVIEW_TOKEN: Token = { id: "review", label: "To review", kind: "flag", test: flagged };
const STATIC: Token[] = [
  over(5000),
  { id: "in", label: "Money in", kind: "flag", test: (t) => t.amount > 0 },
  { id: "out", label: "Money out", kind: "flag", test: (t) => t.amount < 0 },
  REVIEW_TOKEN,
  { id: "stmt", label: "From statement", kind: "flag", test: (t) => t.source === "statement_import" },
  { id: "email", label: "From email", kind: "flag", test: (t) => t.source === "gmail_email" },
  { id: "typed", label: "Typed by you", kind: "flag", test: (t) => t.source === "manual_missed" },
];
export const categoryToken = catToken;

export function suggest(query: string, tokens: Token[], monthRows: Transaction[]): Token[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: Token[] = [];
  const num = q.replace(/[,\s]|rs\.?/g, "");
  if (/^\d+$/.test(num) && +num > 0) out.push(over(+num));
  out.push(...[...new Set(monthRows.map((t) => t.category))].sort().map(catToken), ...STATIC);
  const seen = new Set(tokens.map((t) => t.id));
  const hit = (label: string) => { const l = label.toLowerCase(); return l.includes(q) || l.split(/[\s:&]+/).some((w) => w.startsWith(q)); };
  return out
    .filter((s, i, a) => !seen.has(s.id) && a.findIndex((x) => x.id === s.id) === i && (s.id.startsWith("over:") && /^\d/.test(q) ? true : hit(s.label)))
    .slice(0, 6);
}

export function matchRow(t: Transaction, tokens: Token[], query: string): boolean {
  const cats = tokens.filter((k) => k.kind === "cat");
  if (cats.length && !cats.some((k) => k.test(t))) return false;
  if (!tokens.filter((k) => k.kind !== "cat").every((k) => k.test(t))) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const a = Math.abs(t.amount) / 100, plain = q.replace(/,/g, "");
  return nameOf(t).toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || String(a).includes(plain) || a.toLocaleString("en").includes(q);
}

/* ---------- review: what needs you, one item per decision ---------- */
export type ReviewType = "dup" | "amount" | "suggest" | "confirm";
export const reviewType = (t: Transaction): ReviewType =>
  isDup(t) ? "dup" : t.amount === 0 ? "amount" : t.suggestion?.category && t.suggestionStatus === "pending" ? "suggest" : "confirm";
export const duplicatePair = (t: Transaction, rows: Transaction[]) =>
  t.dedupGroupId ? rows.filter((x) => x.dedupGroupId === t.dedupGroupId && live(x)) : [t];
export const sourceNoun = (s: Transaction["source"]) => (s === "statement_import" ? "your statement" : s === "gmail_email" ? "a NayaPay email" : "something you typed");

export type ReviewItem = { key: string; t: Transaction; type: ReviewType; pair: Transaction[] };
/** One item per purchase that needs a look, and one per possible-duplicate pair. `monthRows` decides what is in scope, `all` supplies the other half of a pair. */
export function reviewItems(monthRows: Transaction[], all: Transaction[]): ReviewItem[] {
  const out: ReviewItem[] = [];
  const seen = new Set<string>();
  for (const t of [...monthRows].sort(byNewest)) {
    if (!flagged(t)) continue;
    const type = reviewType(t);
    const key = type === "dup" && t.dedupGroupId ? `d${t.dedupGroupId}` : `p${t.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, t, type, pair: type === "dup" ? duplicatePair(t, all) : [t] });
  }
  return out;
}
/** The review key a purchase belongs to (its own, or its duplicate pair's). */
export const reviewKeyOf = (t: Transaction) => (isDup(t) && t.dedupGroupId ? `d${t.dedupGroupId}` : `p${t.id}`);

/** The three categories used most recently on other purchases (never "Uncategorized"): what the compact picker offers first. */
export function recentCategories(rows: Transaction[], exceptId?: number, n = 3): string[] {
  const out: string[] = [];
  for (const t of [...rows].sort(byNewest)) {
    if (t.id === exceptId || !live(t) || t.reviewStatus !== "committed" || !t.category || t.category === "Uncategorized" || out.includes(t.category)) continue;
    out.push(t.category);
    if (out.length === n) break;
  }
  return out;
}

/* ---------- context blocks ---------- */
export function merchantContext(t: Transaction, rows: Transaction[]) {
  const same = rows.filter((x) => x.vendorNormalized === t.vendorNormalized && live(x));
  const ym = monthOf(t);
  const inMonth = same.filter((x) => monthOf(x) === ym).sort(byOldest);
  const cnt = inMonth.filter(counted);
  const total = cnt.reduce((n, x) => n + Math.abs(x.amount), 0);
  const hist = [...same].sort(byOldest);
  const idx = hist.findIndex((x) => x.id === t.id);
  const end = idx >= hist.length - 8 ? hist.length : idx + 1;
  const bars = hist.slice(Math.max(0, end - 8), end);
  const gap = (x: Transaction) => Math.abs(Date.parse(x.date) - Date.parse(t.date));
  const similar = same.filter((x) => x.id !== t.id).sort((a, b) => gap(a) - gap(b) || b.id - a.id).slice(0, 3);
  return { month: ym, visits: inMonth.length, nth: inMonth.findIndex((x) => x.id === t.id) + 1, total, average: cnt.length ? total / cnt.length : 0, hasCounted: cnt.length > 0, bars, similar };
}

export function categoryContext(t: Transaction, rows: Transaction[], budgets: Budget[] | null) {
  const ym = monthOf(t), inn = t.amount > 0;
  const pool = rows.filter((x) => counted(x) && monthOf(x) === ym && (inn ? x.amount > 0 : x.amount < 0 && x.category === t.category));
  const sum = pool.reduce((n, x) => n + Math.abs(x.amount), 0);
  const a = Math.abs(t.amount), isCounted = counted(t);
  const plan = inn || !budgets ? null : monthlyBudgets(budgets).find((b) => b.category === t.category)?.limitAmount ?? null;
  const pct = !a ? null : (isCounted ? a / Math.max(sum, 1) : a / (sum + a)) * 100;
  const best = [...pool].sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount) || y.id - x.id).slice(0, 3);
  return { month: ym, inn, sum, count: pool.length, plan, pct, isCounted, best };
}

/** The month closest to `ym` that has any purchases, preferring the earlier one on a tie. */
export function nearestMonth(rows: Transaction[], ym: string): string | null {
  const months = [...new Set(rows.map(monthOf))].filter((m) => m !== ym);
  if (!months.length) return null;
  const d = (m: string) => Math.abs(absMonth(m) - absMonth(ym));
  return months.sort((a, b) => d(a) - d(b) || a.localeCompare(b))[0];
}
