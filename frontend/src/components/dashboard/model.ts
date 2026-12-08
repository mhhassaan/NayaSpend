import type { Budget, Transaction } from "../../types/transaction";
export type Category = {
  category: string;
  totalCents: number;
};
export type Month = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: Category[];
  hasData: boolean;
  biggestPurchase?: {
    vendorRaw: string;
    amountCents: number;
  } | null;
};
export type DetailTab = "Everyday" | "Categories" | "Days" | "Bills";
export type Day = {
  date: string;
  spentCents: number;
  receivedCents: number;
  count: number;
};
export const currentMonth = () => new Date().toISOString().slice(0, 7);
export const shiftMonth = (month: string, delta: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + delta, 1)).toISOString().slice(0, 7);
export const monthName = (month: string, short = false) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en", {
  month: short ? "short" : "long",
  timeZone: "UTC"
});
export const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
export const elapsed = (month: string) => month > currentMonth() ? 0 : month === currentMonth() ? new Date().getUTCDate() : daysIn(month);
export const monthlyBudgets = (budgets: Budget[]) => budgets.filter(b => b.periodType === "monthly");
export function budgetState(spent: number, limit: number) {
  return spent > limit ? "Over budget" : spent >= limit * .8 ? "Close to limit" : "Within budget";
}
export const eligible = (t: Transaction) => t.reviewStatus === "committed" && !t.deletedAt && t.dedupResolution !== "discarded" && t.dedupResolution !== "pending";
export const colors = ["#381d2a", "#c4b8ff", "#ff5018", "#ffc6d4", "#8c8085", "#d9d2d5"];
const art = import.meta.glob<string>("../../assets/dashboard/*-t.webp", {
  eager: true,
  import: "default"
});
export const artSrc = (name: string) => art[`../../assets/dashboard/${name}-t.webp`];
export const categoryArt = (category: string) => /food|coffee|dining/i.test(category) ? "food" : /grocer/i.test(category) ? "groceries" : /transport|fuel/i.test(category) ? "transport" : /util|bill/i.test(category) ? "utilities" : "nayapay-receipt";

// ---------- hero stat section (left to spend, coming up, against last month) ----------
export type DueItem = { name: string; date: string; cents: number; kind: "bill" | "subscription" };
type DueBill = { vendor: string; expectedAmount: number; expectedInterval?: string; nextDueDate: string };
type DueSub = { displayName: string; kind: string; status: string; amountCents: number | null; interval: string | null; nextDueDate: string | null };
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Bills and subscriptions still due in `month`: due date from `today` to month end. A bill drops out of this
 * once it is paid because its next due date moves on. Weekly ones count once per remaining week. Trials, ended
 * and dismissed subscriptions, and subscriptions with no known amount are left out.
 */
export function dueThisMonth(input: { today: string; month: string; bills?: DueBill[]; subscriptions?: DueSub[] }): { items: DueItem[]; totalCents: number } {
  const end = `${input.month}-${String(daysIn(input.month)).padStart(2, "0")}`;
  const items: DueItem[] = [];
  const add = (name: string, cents: number, first: string, weekly: boolean, kind: DueItem["kind"]) => {
    for (let d = first.slice(0, 10); d <= end; d = plusDays(d, 7)) {
      if (d >= input.today) items.push({ name, date: d, cents, kind });
      if (!weekly) break;
    }
  };
  for (const b of input.bills ?? []) add(b.vendor, b.expectedAmount, b.nextDueDate, /week/i.test(b.expectedInterval ?? ""), "bill");
  for (const s of input.subscriptions ?? []) {
    if (s.kind === "subscription" && s.status === "active" && s.amountCents != null && s.nextDueDate) add(s.displayName, s.amountCents, s.nextDueDate, s.interval === "weekly", "subscription");
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  return { items, totalCents: items.reduce((t, i) => t + i.cents, 0) };
}

export type LeftToSpend = {
  /** plan minus spent in planned categories, minus what is still due this month (current month only) */
  leftCents: number;
  over: boolean;
  /** share of the plan already spent or spoken for, whole percent (can pass 100) */
  usedPct: number;
  /** 0..1 for the ring */
  fill: number;
  /** left to spend over the days left including today; only when positive and the current month */
  perDayCents: number | null;
  daysLeft: number;
};
/** The headline figure. `budget` is the sum of monthly plans in cents, or null when there is no plan. */
export function leftToSpend(input: { budget: number | null; budgetSpent: number; comingCents: number; isCurrent: boolean; today: string; month: string }): LeftToSpend | null {
  if (input.budget === null) return null;
  const coming = input.isCurrent ? input.comingCents : 0;
  const leftCents = input.budget - input.budgetSpent - coming;
  const committed = input.budgetSpent + coming;
  const daysLeft = Math.max(1, daysIn(input.month) - Number(input.today.slice(8, 10)) + 1);
  const perDay = leftCents / daysLeft;
  return {
    leftCents,
    over: leftCents < 0,
    usedPct: input.budget > 0 ? Math.round((committed / input.budget) * 100) : committed > 0 ? 100 : 0,
    fill: input.budget > 0 ? Math.min(1, Math.max(0, committed / input.budget)) : committed > 0 ? 1 : 0,
    perDayCents: input.isCurrent && leftCents > 0 && Math.round(perDay / 100) >= 1 ? Math.round(perDay) : null,
    daysLeft,
  };
}

/** Spent so far this month against last month up to the same day of the month. Null when last month's days are unknown. */
export function againstLastMonth(input: { thisCents: number; day: number; previousDays?: Day[] }): { lastCents: number; diffCents: number; same: boolean } | null {
  if (!input.previousDays) return null;
  const lastCents = input.previousDays.filter((d) => Number(d.date.slice(8, 10)) <= input.day).reduce((t, d) => t + d.spentCents, 0);
  const diffCents = input.thisCents - lastCents;
  return { lastCents, diffCents, same: Math.round(input.thisCents / 100) === Math.round(lastCents / 100) };
}
