import type { Budget, Transaction } from "../../types/transaction";
import { daysIn, monthName, shiftMonth } from "../dashboard/model";
import { firstName, helloFor, type Greeting } from "../dashboard/greetingText";
import { counted, isDup, live, monthOf, needsReview } from "../transactions/model";

// Pure helpers for the Budgets page (draft D3 "Shelves"): what a plan is this month, which shelf it sits on,
// the plain-language sentences, the pace line and the rebalance maths. No React in here.

export type MonthlyTrends = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: { category: string; totalCents: number }[];
  hasData: boolean;
};

export type Status = "over" | "close" | "ok" | "unused";

export type Plan = {
  id: number;
  budget: Budget;
  category: string;
  limit: number;
  spent: number;
  left: number;
  ratio: number;
  status: Status;
  /** Where the month would end if spending kept its pace (the viewed month only). */
  projected: number;
  perDay: number;
  /** 80 or 100 when we emailed about this plan this month, else null. */
  alert: string | null;
};

export type View = {
  month: string;
  cur: boolean;
  day: number;
  dim: number;
  daysLeft: number;
  plans: Plan[];
  unplanned: { category: string; total: number }[];
  totalPlanned: number;
  spentPlanned: number;
  spentAll: number;
  left: number;
  noSpend: boolean;
};

/* ---------- money ---------- */
const grp = (n: number) => Math.round(n).toLocaleString("en");
/** Whole rupees for sentences: "Rs. 4,569". */
export const rs = (c: number) => `${c < 0 ? "-" : ""}Rs. ${grp(Math.abs(c) / 100)}`;
/** Exact when there are paisa, whole otherwise. */
export const rsx = (c: number) => (c % 100 === 0 ? rs(c) : `Rs. ${(Math.abs(c) / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const compact = (c: number) => {
  const r = Math.abs(c) / 100;
  if (r >= 1e9) return `${(r / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (r >= 1e6) return `${(r / 1e6).toFixed(r >= 1e8 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (r >= 1e4) return `${(r / 1e3).toFixed(0)}k`;
  if (r >= 1e3) return `${(r / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(r));
};
export const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

// Round to a number a person would type: 500s under 10k, 1,000s under 100k, then the next round figure.
const niceStep = (r: number) => (r < 10000 ? 500 : r < 100000 ? 1000 : Math.pow(10, Math.floor(Math.log10(r)) - 1));
export const niceUp = (c: number) => { const r = c / 100; return r <= 0 ? 0 : Math.ceil(r / niceStep(r)) * niceStep(r) * 100; };
export const niceDown = (c: number) => { const r = c / 100; return r <= 0 ? 0 : Math.floor(r / niceStep(r)) * niceStep(r) * 100; };

export const MAX_LIMIT = 99999999 * 100;
/** A typed rupee amount ("12,500", "Rs. 800") to cents, or a plain reason it can't be used. */
export function parseAmount(input: string): { cents: number } | { error: string } {
  const t = input.replace(/rs\.?|,|\s/gi, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { error: "Enter a limit greater than zero." };
  const cents = Math.round(parseFloat(t) * 100);
  if (cents <= 0) return { error: "Enter a limit greater than zero." };
  if (cents > MAX_LIMIT) return { error: "Keep it under Rs. 100,000,000." };
  return { cents };
}
/** Cents back into the input box: "12,500" or "12,500.50". */
export const fmtInput = (c: number) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/* ---------- the derived month ---------- */
const statusOf = (spent: number, limit: number): Status => (spent > limit ? "over" : spent === 0 ? "unused" : spent / limit >= 0.9 ? "close" : "ok");

export const monthlyPlans = (budgets: Budget[]) => budgets.filter((b) => b.periodType === "monthly" || !b.periodType);

export function buildView(month: string, budgets: Budget[], trends: MonthlyTrends | undefined, now: Date = new Date()): View {
  const nowMonth = now.toISOString().slice(0, 7);
  const cur = month === nowMonth;
  const dim = daysIn(month);
  const day = cur ? now.getUTCDate() : dim;
  const daysLeft = cur ? dim - day + 1 : 0;
  const spentBy = new Map((trends?.byCategory ?? []).map((c) => [c.category, c.totalCents]));
  const monthStart = `${nowMonth}-01`;
  const plans: Plan[] = monthlyPlans(budgets).map((b) => {
    const spent = spentBy.get(b.category) ?? 0;
    const limit = b.limitAmount;
    const left = limit - spent;
    return {
      id: b.id, budget: b, category: b.category, limit, spent, left,
      ratio: limit > 0 ? spent / limit : 0,
      status: statusOf(spent, limit),
      projected: cur && day > 0 ? Math.round((spent / day) * dim) : spent,
      perDay: cur && left > 0 ? Math.floor(left / daysLeft) : 0,
      alert: cur && b.lastAlertedThreshold && (b.lastAlertedPeriodStart ?? "").slice(0, 10) === monthStart ? b.lastAlertedThreshold : null,
    };
  });
  const planned = new Set(budgets.map((b) => b.category));
  const unplanned = (trends?.byCategory ?? []).filter((c) => c.totalCents > 0 && !planned.has(c.category)).map((c) => ({ category: c.category, total: c.totalCents })).sort((a, b) => b.total - a.total);
  const totalPlanned = plans.reduce((a, p) => a + p.limit, 0);
  const spentPlanned = plans.reduce((a, p) => a + p.spent, 0);
  const spentAll = spentPlanned + unplanned.reduce((a, u) => a + u.total, 0);
  return { month, cur, day, dim, daysLeft, plans, unplanned, totalPlanned, spentPlanned, spentAll, left: totalPlanned - spentPlanned, noSpend: spentAll === 0 };
}

/* ---------- the shelves ---------- */
const isNeed = (v: View, p: Plan) => p.status === "over" || (v.cur && p.status === "close");
export const needs = (v: View) => v.plans.filter((p) => isNeed(v, p)).sort((a, b) => (a.status === "over" ? 0 : 1) - (b.status === "over" ? 0 : 1) || b.ratio - a.ratio);
const calm = (v: View) => v.plans.filter((p) => !isNeed(v, p)).sort((a, b) => b.ratio - a.ratio);
export function shelves(v: View) {
  const rest = calm(v);
  return { needs: needs(v), on: rest.filter((p) => p.spent > 0), unused: rest.filter((p) => p.spent === 0) };
}
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((a, r) => a + f(r), 0);

export type Shelf = { key: "needs" | "on" | "unused"; title: string; summary: string; art: string; plans: Plan[]; emptyArt: string; emptyText: string };
export function shelfList(v: View): Shelf[] {
  const sp = shelves(v);
  const over = sp.needs.filter((p) => p.status === "over");
  const closeN = sp.needs.length - over.length;
  const n = (rows: Plan[]) => count(rows.length, "plan", "plans");
  const sNeeds = sp.needs.length
    ? `${n(sp.needs)} · ${[over.length ? `${rs(sum(over, (p) => p.spent - p.limit))} over` : "", closeN ? `${closeN} almost used up` : ""].filter(Boolean).join(" · ")}`
    : v.cur ? "Nothing needs you right now" : "No plan went over";
  const sOn = sp.on.length ? `${n(sp.on)} · ${rs(sum(sp.on, (p) => Math.max(0, p.left)))} ${v.cur ? "left" : "under"}` : "Nothing in progress yet";
  const sUn = sp.unused.length ? `${n(sp.unused)} · ${rs(sum(sp.unused, (p) => p.limit))} planned` : "Every plan has been used";
  return [
    { key: "needs", title: v.cur ? "Needs a look" : "Went over", summary: sNeeds, art: over.length ? "budget-progress" : "budget-buffer", plans: sp.needs, emptyArt: "budget-success", emptyText: v.cur ? "You’re on track. Nothing to fix." : "Every plan stayed within its limit." },
    { key: "on", title: v.cur ? "On track" : "Within the plan", summary: sOn, art: "budget-success", plans: sp.on, emptyArt: "pace-ring", emptyText: "Plans show up here once you spend from them." },
    { key: "unused", title: "Not used yet", summary: sUn, art: "kept-savings", plans: sp.unused, emptyArt: "mascot-piggy", emptyText: "Every plan has had a purchase." },
  ];
}

/** The one number on a card: what is left, or how much over. */
export const leftText = (p: Plan) => (p.status === "over" ? { n: rsx(p.spent - p.limit), t: "over" } : { n: rsx(p.left), t: "left" });
export const statusWord = (p: Plan, v: View) => (p.status === "over" ? "Over the plan" : p.status === "close" && v.cur ? "Almost used up" : p.spent === 0 ? "Not used yet" : "On track");

/* ---------- sentences: segments, so the page can highlight a figure without raw HTML ---------- */
export type Seg = string | { hl: string; bad?: boolean };
const hl = (t: string, bad = false): Seg => ({ hl: t, bad });

export function planSay(p: Plan, v: View): Seg[] {
  const mon = monthName(v.month);
  if (!v.cur) {
    if (p.spent === 0) return [`Nothing was spent in ${mon}.`];
    return p.spent > p.limit ? [`${mon} finished `, hl(`${rsx(p.spent - p.limit)} over`, true), "."] : [`${mon} finished `, hl(`${rsx(p.limit - p.spent)} under`), "."];
  }
  if (p.spent > p.limit) return ["You’re ", hl(`over by ${rsx(p.spent - p.limit)}`, true), ". Purchases still count, nothing is blocked."];
  if (p.spent === 0) return ["Nothing spent yet. ", hl(rs(p.limit)), ` is yours for ${mon}.`];
  const per = p.left > 0 && p.perDay > 0 ? (v.daysLeft <= 1 ? `${rs(p.left)} for today` : `about ${rs(p.perDay)} a day for ${v.daysLeft} more days`) : "";
  return [`${p.status === "close" ? "Almost used up" : "On track"}. `, hl(`${rsx(p.left)} left`), per ? `, ${per}` : "", "."];
}
export const segText = (s: Seg[]) => s.map((x) => (typeof x === "string" ? x : x.hl)).join("");

export const estimating = (v: View, p: Plan) => v.cur && v.day < v.dim && p.spent > 0;
export const chartNote = (v: View, p: Plan) =>
  `The solid line is what you’ve spent. The dashed line spreads your limit evenly across the month${estimating(v, p) ? ", and the dotted tail is our guess for month end" : ""}.`;
export function estimate(v: View, p: Plan): string {
  if (!v.cur) {
    if (p.spent === 0) return `Nothing was spent in ${monthName(v.month)}.`;
    return p.spent > p.limit ? `${monthName(v.month)} finished ${rsx(p.spent - p.limit)} over.` : `${monthName(v.month)} finished ${rsx(p.limit - p.spent)} under.`;
  }
  if (p.spent === 0) return `Nothing spent yet. Spending about ${rs(Math.round(p.limit / v.dim))} a day would use your limit evenly.`;
  if (p.spent > p.limit) return v.day >= v.dim ? `The month ends today ${rsx(p.spent - p.limit)} over.` : `If spending stays like this, you’ll end the month about ${rs(Math.max(p.projected, p.spent) - p.limit)} over.`;
  if (v.day >= v.dim) return `The month ends today with ${rsx(p.left)} left.`;
  return p.projected > p.limit ? `If spending stays like this, you’ll end about ${rs(p.projected - p.limit)} over.` : `If spending stays like this, you’ll end about ${rs(p.limit - p.projected)} under.`;
}

/** "Food and Health" / "Food, Health and 2 more" */
export const nameList = (names: string[]) => (names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`);

/* ---------- the one-line greeting ---------- */
export function budgetGreeting(v: View, hour: number, displayName: string | null | undefined, kind?: "error"): Greeting {
  const { lead, question } = helloFor(hour);
  const name = firstName(displayName);
  const base = { hello: `${lead}${name ? `, ${name}` : ""}${question ? "?" : "."}`, name };
  const mon = monthName(v.month);
  if (kind === "error") return { ...base, pre: "We couldn’t load ", fx: "your budgets", post: ".", tone: "warn", emoji: "😕" };
  if (!v.plans.length) {
    if (v.noSpend) return { ...base, pre: "No plans and ", fx: "nothing spent", post: ` yet in ${mon}.`, tone: "muted", emoji: "🌱" };
    return { ...base, pre: "You’ve spent ", fx: rs(v.spentAll), post: v.cur ? " so far, with no plans yet." : ` in ${mon}, with no plans.`, tone: "muted", emoji: "👀" };
  }
  if (!v.cur) {
    const under = v.left >= 0;
    return { ...base, pre: `${mon} ended `, fx: `${rs(Math.abs(v.left))} ${under ? "under" : "over"}`, post: " your plan.", tone: under ? "good" : "warn", emoji: under ? "🎉" : "📉" };
  }
  if (v.noSpend) return { ...base, pre: "Nothing spent yet. ", fx: `${rs(v.left)} planned`, post: ` for ${mon}.`, tone: "muted", emoji: "🌱" };
  if (v.left < 0) return { ...base, pre: "You’re ", fx: `${rsx(-v.left)} over`, post: " your plan this month.", tone: "warn", emoji: "🫣" };
  if (v.left < v.totalPlanned * 0.1) return { ...base, pre: "You have ", fx: `${rs(v.left)} left`, post: v.daysLeft <= 1 ? " for today." : ` for the last ${v.daysLeft} days.`, tone: "accent", emoji: "⏳" };
  return { ...base, pre: "You have ", fx: `${rs(v.left)} left`, post: ", and you’re on track.", tone: "good", emoji: "🌿" };
}

/* ---------- purchases and pace, from the transactions list ---------- */
export const purchasesOf = (rows: Transaction[], category: string, month: string) =>
  rows.filter((t) => counted(t) && t.amount < 0 && t.category === category && monthOf(t) === month);
export const biggest = (rows: Transaction[]) => rows.slice().sort((a, b) => a.amount - b.amount || b.date.localeCompare(a.date));

/** Cumulative spending by day: index 0 is the start of the month, index d the end of day d; null after today. */
export function paceSeries(v: View, purchases: Transaction[]): (number | null)[] {
  const byDay = new Array<number>(v.dim + 1).fill(0);
  for (const t of purchases) {
    const d = +t.date.slice(8, 10);
    if (d >= 1 && d <= v.dim) byDay[d] -= t.amount;
  }
  const out: (number | null)[] = [0];
  let run = 0;
  for (let d = 1; d <= v.dim; d++) { run += byDay[d]; out.push(d <= v.day ? run : null); }
  return out;
}

/** Purchases held out of the totals in a month: waiting for review, or possible duplicates. */
export function excludedIn(rows: Transaction[], month: string) {
  const inMonth = rows.filter((t) => live(t) && t.amount < 0 && monthOf(t) === month);
  return { pending: inMonth.filter(needsReview).length, dupes: inMonth.filter((t) => !needsReview(t) && isDup(t)).length };
}
export function excludedNote(x: { pending: number; dupes: number }): string {
  if (!x.pending && !x.dupes) return "";
  const parts = [x.pending ? `${count(x.pending, "purchase", "purchases")} waiting for review` : "", x.dupes ? `${count(x.dupes, "possible duplicate", "possible duplicates")}` : ""].filter(Boolean);
  return `${parts.join(" and ")} ${x.pending + x.dupes === 1 ? "isn’t" : "aren’t"} counted.`;
}

/* ---------- last 3 months, against today's limit ---------- */
export type HistoryRow = { month: string; spent: number };
export const historyMonths = (month: string) => [-3, -2, -1].map((d) => shiftMonth(month, d));

/* ---------- first run: plans suggested from the latest month with spending ---------- */
export type Suggestion = { category: string; last: number; suggested: number };
export function suggestions(months: { month: string; byCategory: { category: string; totalCents: number }[] }[], now: string): { month: string; items: Suggestion[] } | null {
  const past = months.filter((m) => m.month < now && m.byCategory.some((c) => c.totalCents > 0)).sort((a, b) => b.month.localeCompare(a.month))[0];
  if (!past) return null;
  const items = past.byCategory
    .filter((c) => c.totalCents > 0 && !/transfer|cash withdraw/i.test(c.category))
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, 5)
    .map((c) => ({ category: c.category, last: c.totalCents, suggested: Math.max(niceUp(c.totalCents), 10000) }));
  return items.length ? { month: past.month, items } : null;
}

/* ---------- rebalance: same total, room moved from plans with spare to plans running over ---------- */
export type RebalanceChange = { plan: Plan; was: number; now: number; d: number };
export type Rebalance = { changes: RebalanceChange[]; total: number; from: RebalanceChange[]; to: RebalanceChange[] };
export function rebalance(v: View): Rebalance | null {
  if (!v.cur || v.noSpend) return null;
  const need = v.plans.filter((p) => p.status === "over" && p.limit > 0).map((p) => ({ p, want: Math.max(niceUp(p.projected - p.limit), 0) })).filter((x) => x.want > 0).sort((a, b) => b.want - a.want);
  if (!need.length) return null;
  // Spare room: only plans that already have purchases (an unused plan may be saved for a bill that hasn't come yet), at most 60% of the room.
  const give = v.plans.filter((p) => p.spent > 0 && p.projected < p.limit).map((p) => ({ p, room: niceDown(Math.floor((p.limit - p.projected) * 0.6)) })).filter((x) => x.room > 0).sort((a, b) => b.room - a.room);
  if (!give.length) return null;
  // Moving room can only fix a small overshoot: skip plans that are over by more than the spare room could ever cover.
  const spare = give.reduce((a, g) => a + g.room, 0);
  for (let i = need.length - 1; i >= 0; i--) if (need[i].want > spare) need.splice(i, 1);
  if (!need.length) return null;
  const moves: { from: Plan; to: Plan; amount: number }[] = [];
  for (const n of need) {
    let want = n.want;
    for (const g of give) {
      if (want <= 0) break;
      const amt = Math.min(g.room, want);
      if (amt <= 0) continue;
      g.room -= amt; want -= amt;
      moves.push({ from: g.p, to: n.p, amount: amt });
    }
  }
  if (!moves.length) return null;
  const delta = new Map<number, number>();
  for (const m of moves) { delta.set(m.from.id, (delta.get(m.from.id) ?? 0) - m.amount); delta.set(m.to.id, (delta.get(m.to.id) ?? 0) + m.amount); }
  const changes = [...delta].map(([id, d]) => { const plan = v.plans.find((x) => x.id === id)!; return { plan, was: plan.limit, now: plan.limit + d, d }; }).sort((a, b) => a.d - b.d);
  return { changes, total: moves.reduce((a, m) => a + m.amount, 0), from: changes.filter((c) => c.d < 0), to: changes.filter((c) => c.d > 0) };
}
export function rebalanceSay(rb: Rebalance): string {
  const to = rb.to.map((c) => c.plan.category), from = rb.from.map((c) => c.plan.category);
  return `${nameList(to)} ${to.length > 1 ? "are" : "is"} running over. Moving ${rs(rb.total)} from ${nameList(from)} would cover ${to.length > 1 ? "them" : "it"}.`;
}

/* ---------- artwork per category ---------- */
const ART: [RegExp, string][] = [[/food|dining|coffee|cafe/i, "food"], [/grocer/i, "groceries"], [/transport|fuel|ride/i, "transport"], [/util|bill/i, "utilities"], [/shop/i, "ic-cart"], [/health|doctor|medic|gym|care/i, "ic-gym"], [/entertain|music|movie|game/i, "ic-music"], [/subscr|stream/i, "ic-stream"], [/phone|internet|wifi/i, "ic-wifi"], [/transfer|cash|withdraw/i, "ic-wallet"], [/educat|school|tuition/i, "ic-cal"], [/emergency|saving/i, "kept-savings"], [/gift|charity/i, "ic-inbox"], [/insur|tax|home|pet/i, "ic-lock"], [/travel/i, "ic-ride"]];
export const categoryTile = (category: string) => ART.find(([re]) => re.test(category))?.[1] ?? "mascot-receipt";

export const shortDate = (iso: string) => `${+iso.slice(8, 10)} ${monthName(iso.slice(0, 7), true)}`;
