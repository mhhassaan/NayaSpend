import type { Budget, Category, CategoryRule, Transaction } from "../../types/transaction";
import type { Greeting } from "../dashboard/greetingText";
import { shiftMonth } from "../dashboard/model";
import { counted, monthOf, plural, rsWhole, sentence } from "../transactions/model";

// Pure helpers behind the Categories page: each category's month, the payments that need a home, the header sentence.

export const UNCATEGORIZED = "Uncategorized";

export type CardData = {
  category: Category;
  /** Money out this month, in paisa. */
  sum: number;
  /** Payments counted this month. */
  count: number;
  /** Money out last month. */
  last: number;
  /** Whole percent of the month's spending (0 when the month has none). */
  share: number;
  rules: CategoryRule[];
};

export type PageData = { cards: CardData[]; total: number; needs: Transaction[]; top: CardData | null };

const out = (t: Transaction) => t.amount < 0;

/** Month totals per category, biggest first (quiet ones after, in list order), and what still needs a home. Uncategorized has no card: it is "Needs a home". */
export function buildPage(categories: Category[], rows: Transaction[], rules: CategoryRule[], month: string): PageData {
  const prev = shiftMonth(month, -1);
  const mine = rows.filter(counted);
  const inMonth = mine.filter((t) => monthOf(t) === month);
  const sums = new Map<string, { sum: number; count: number }>();
  for (const t of inMonth) if (out(t)) { const s = sums.get(t.category) ?? { sum: 0, count: 0 }; s.sum -= t.amount; s.count += 1; sums.set(t.category, s); }
  const lasts = new Map<string, number>();
  for (const t of mine) if (monthOf(t) === prev && out(t)) lasts.set(t.category, (lasts.get(t.category) ?? 0) - t.amount);
  const total = [...sums.values()].reduce((n, s) => n + s.sum, 0);

  const cards = categories.filter((c) => c.name !== UNCATEGORIZED).map((category, i): CardData & { i: number } => {
    const s = sums.get(category.name);
    return { i, category, sum: s?.sum ?? 0, count: s?.count ?? 0, last: lasts.get(category.name) ?? 0, share: total && s ? Math.round((s.sum / total) * 100) : 0, rules: rules.filter((r) => r.category === category.name) };
  }).sort((a, b) => (b.sum > 0 ? 1 : 0) - (a.sum > 0 ? 1 : 0) || b.sum - a.sum || a.i - b.i);

  const needs = inMonth.filter((t) => t.category === UNCATEGORIZED && t.amount !== 0).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  return { cards, total, needs, top: cards[0]?.sum ? cards[0] : null };
}

/** How the month splits, for the stacked bar and its legend: the categories with spending, biggest first, Uncategorized last. */
export function splitOf(page: PageData, rows: Transaction[], month: string) {
  const uncat = rows.filter((t) => counted(t) && monthOf(t) === month && out(t) && t.category === UNCATEGORIZED).reduce((n, t) => n - t.amount, 0);
  const parts = page.cards.filter((c) => c.sum > 0).map((c) => ({ name: c.category.name, sum: c.sum }));
  if (uncat > 0) parts.push({ name: UNCATEGORIZED, sum: uncat });
  return parts;
}

export function planFor(budgets: Budget[] | undefined, category: string): Budget | undefined {
  return budgets?.find((b) => b.category === category && b.periodType === "monthly");
}

/** What deleting (or merging) a category does to its plan, in a sentence; null when it has none. */
export function planNote(plan: Budget | undefined, moveTo: string, targetHasPlan: boolean): string | null {
  if (!plan) return null;
  if (moveTo === UNCATEGORIZED) return "Its plan in Budgets goes away, since Uncategorized has no plan.";
  return targetHasPlan ? `Its plan in Budgets adds to ${moveTo}’s plan.` : `Its plan in Budgets moves to ${moveTo}.`;
}

type Say = { pre: string; fx: string; post: string; emoji: string };
/** The header one-liner: the same hello as the other pages, then one true sentence about the month. */
export function categoriesGreeting(hour: number, displayName: string | null | undefined, ctx: { month: string; monthName: string; page: PageData | null; failed?: boolean }): Greeting {
  const say = (s: Say) => sentence(hour, displayName, s);
  if (ctx.failed) return say({ pre: "We couldn’t load your ", fx: "categories", post: ".", emoji: "😕" });
  if (!ctx.page) return say({ pre: "Getting ", fx: "your categories", post: " ready.", emoji: "⏳" });
  const { needs, top, total } = ctx.page;
  if (needs.length) return say({ pre: "", fx: plural(needs.length, "payment", "payments"), post: ` in ${ctx.monthName} ${needs.length === 1 ? "needs" : "need"} a home.`, emoji: "🏷️" });
  if (top && total) return say({ pre: "Most of ", fx: `${ctx.monthName}’s ${rsWhole(total)}`, post: ` went to ${top.category.name}.`, emoji: "🗂️" });
  return say({ pre: "Nothing spent ", fx: `in ${ctx.monthName}`, post: " yet, so every category is resting.", emoji: "🌿" });
}
