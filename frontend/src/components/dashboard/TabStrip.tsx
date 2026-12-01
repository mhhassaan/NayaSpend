import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Bill, Budget, Transaction } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import type { Category, Day, DetailTab } from "./model";

// The headline strip under the tab control: one number and a short line for the open tab,
// with a link to the page that has the rest (round 12, D3 layout).
export type TabSummary = { num: string; sub: string; sentence: ReactNode };

const utcDay = (offset = 0) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
const short = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function tabSummaries(input: { transactions: Transaction[]; budgets: Budget[]; byCategory: Category[]; days?: Day[]; bills?: Bill[] }): Record<DetailTab, TabSummary> {
  const out = input.transactions.filter((t) => t.amount < 0);
  const recent = out.filter((t) => t.date.slice(0, 10) >= utcDay(1));
  const recentTotal = recent.reduce((n, t) => n - t.amount, 0);
  const spentIn = (c: string) => input.byCategory.find((x) => x.category === c)?.totalCents ?? 0;
  const over = input.budgets.filter((b) => spentIn(b.category) > b.limitAmount);
  const worst = [...over].sort((a, b) => spentIn(b.category) - b.limitAmount - (spentIn(a.category) - a.limitAmount))[0];
  const biggest = [...(input.days ?? [])].sort((a, b) => b.spentCents - a.spentCents)[0];
  const upcoming = [...(input.bills ?? [])].filter((b) => b.nextDueDate >= utcDay(0)).sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  const upcomingTotal = upcoming.reduce((n, b) => n + b.expectedAmount, 0);

  return {
    Everyday: recent.length
      ? { num: formatCents(recentTotal), sub: `${plural(recent.length, "purchase")} in the last two days`, sentence: <><b>{plural(recent.length, "purchase")}</b> in the last two days, <b>{formatCents(recentTotal)}</b> in all.</> }
      : { num: "Nothing new", sub: "no purchases in the last two days", sentence: <>No purchases in the last two days.</> },
    Categories: input.budgets.length
      ? {
          num: plural(input.budgets.length, "plan"),
          sub: over.length ? `${over.length} above plan` : "all within plan",
          sentence: over.length && worst
            ? <><b>{plural(input.budgets.length, "plan")}</b> this month. <b>{worst.category}</b> is above its plan by <b>{formatCents(spentIn(worst.category) - worst.limitAmount)}</b>.</>
            : <><b>{plural(input.budgets.length, "plan")}</b> this month, and every one is within its limit.</>,
        }
      : { num: "No plans yet", sub: "add one in Budgets", sentence: <>No category plans yet. Add one in Budgets.</> },
    Days: biggest && biggest.spentCents > 0
      ? { num: short(biggest.date), sub: `your biggest day · ${formatCents(biggest.spentCents)}`, sentence: <><b>{short(biggest.date)}</b> was your biggest day at <b>{formatCents(biggest.spentCents)}</b>.</> }
      : { num: "No spending yet", sub: "this month", sentence: <>No spending recorded yet this month.</> },
    Bills: upcoming.length
      ? { num: `${upcoming.length} due`, sub: `next: ${upcoming[0].vendor}, ${short(upcoming[0].nextDueDate)}`, sentence: <><b>{plural(upcoming.length, "bill")}</b> coming up, <b>{formatCents(upcomingTotal)}</b> in total. The next is <b>{upcoming[0].vendor}</b> on <b>{short(upcoming[0].nextDueDate)}</b>.</> }
      : { num: "None due", sub: "nothing scheduled ahead", sentence: <>No bills scheduled ahead.</> },
  };
}

export function SummaryStrip({ tab, summary, to }: { tab: DetailTab; summary: TabSummary; to: string }) {
  return (
    <div className="nd-strip" key={tab}>
      <div className="nd-strip-lead"><span className="nd-strip-num">{summary.num}</span><span className="nd-strip-sub">{summary.sub}</span></div>
      <Link className="nd-strip-more" to={to}>See all <span aria-hidden="true">›</span></Link>
    </div>
  );
}
