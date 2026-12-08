import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import type { SubscriptionRow } from "../../api/subscriptions";
import type { Bill } from "../../types/transaction";
import { FirstLoadMoney } from "./FirstLoadMoney";
import { rupees } from "./greetingText";
import { againstLastMonth, artSrc, daysIn, dueThisMonth, elapsed, leftToSpend, monthName, shiftMonth, type Day, type Month } from "./model";

type Status = "loading" | "error" | "ready";
const Chev = () => (
  <svg className="nd-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const when = (iso: string) => {
  const t = new Date().toISOString().slice(0, 10);
  const n = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${t}T00:00:00Z`)) / 86400000);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `on ${new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
};

// The month summary (round 12 D3 layout): the month ruler on top, then the answer (what was
// spent), the plan bar, the hero stat section (left to spend ring + three linked facts), and a review line when something waits.
export function SummaryCard({
  ruler,
  data,
  previous,
  isCurrent,
  now,
  budget,
  budgetSpent,
  budgetStatus,
  bills,
  subscriptions,
  previousDays,
  previousLoading,
  billsStatus,
  review,
  updating,
  onNow,
  onRetryBudgets,
  onRetryBills,
}: {
  ruler: ReactNode;
  data: Month;
  previous?: Month;
  isCurrent: boolean;
  now: string;
  budget: number | null;
  budgetSpent: number;
  budgetStatus: Status;
  bills?: Bill[];
  subscriptions?: SubscriptionRow[];
  previousDays?: Day[];
  previousLoading?: boolean;
  billsStatus: Status;
  review: number;
  updating: boolean;
  onNow: () => void;
  onRetryBudgets: () => void;
  onRetryBills: () => void;
}) {
  const shown = data.month;
  const mon = monthName(shown);
  const days = elapsed(shown);
  const left = budget === null ? null : budget - budgetSpent;
  const used = budget ? Math.round((budgetSpent / budget) * 100) : null;
  const delta = previous?.spentCents ? Math.round(((data.spentCents - previous.spentCents) / previous.spentCents) * 100) : null;
  const kept = data.receivedCents - data.spentCents;
  const today = new Date().toISOString().slice(0, 10);
  const due = dueThisMonth({ today, month: shown, bills, subscriptions });
  const next = due.items[0];
  const lts = leftToSpend({ budget, budgetSpent, comingCents: due.totalCents, isCurrent, today, month: shown });
  const planLeft = budget === null ? 0 : budget - budgetSpent;
  const vs = againstLastMonth({ thisCents: data.spentCents, day: days, previousDays });

  return (
    <section className="nd-card" aria-label="Monthly spending overview">
      <div className="nd-band">{ruler}</div>
      <div className="nd-top" aria-busy={updating}>
        <div className="nd-swap">
          <p className="nd-spent-l">
            <span>{isCurrent ? `Spent so far in ${mon}` : `Spent in ${mon} ${shown.slice(0, 4)}`}</span>
            {!isCurrent && (
              <button type="button" className="nd-back" onClick={onNow}>
                Back to {monthName(now)}
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
            )}
          </p>
          <p className="nd-figure"><FirstLoadMoney cents={data.spentCents} /></p>
          <p className="nd-delta">
            {delta === null ? (
              days ? `${isCurrent ? `Days 1–${days}` : `All ${daysIn(shown)} days`}` : "No days elapsed yet"
            ) : delta === 0 ? (
              <>About the same as {monthName(previous!.month)}{isCurrent ? " so far" : ""}</>
            ) : (
              <>
                <b className={delta > 0 ? "up" : "down"}>{Math.abs(delta)}% {delta > 0 ? "more" : "less"}</b> than {monthName(previous!.month)}
                {isCurrent ? ` · day ${days} of ${daysIn(shown)}` : ""}
              </>
            )}
          </p>
        </div>
        <img className="nd-art" src={artSrc("kept-savings")} alt="" />
      </div>
      {updating && <p className="sr-only" role="status">Loading {mon}…</p>}

      {budget !== null && (
        <div className="nd-plan nd-swap">
          <div className="nd-meter" role="img" aria-label={`${used}% of the monthly plan used`}>
            <i className={left !== null && left < 0 ? "is-over" : ""} style={{ transform: `scaleX(${Math.min(1, budgetSpent / budget)})` }} />
          </div>
          <div className="nd-meter-row">
            <span><b>{rupees(budgetSpent)}</b> of {rupees(budget)}</span>
          </div>
        </div>
      )}

      <div className="nd-hero nd-swap">
        <ul className="nd-cols" style={{ "--n": isCurrent ? 3 : 2 } as CSSProperties}>
          <li>
            <Link className="nd-col" to="/transactions">
              <span className="nd-rk">Spending</span>
              <span className="nd-cv">{rupees(data.spentCents)}</span>
              <span className="nd-rsub">
                {budget === null ? (budgetStatus === "error" ? "Plan unavailable" : budgetStatus === "loading" ? " " : "No plan set") : planLeft >= 0 ? `${rupees(planLeft)} left in your plan${isCurrent ? ", before bills" : ""}` : `${rupees(-planLeft)} over your plan`}
              </span>
              <span className="nd-rsub2">
                {vs === null ? (previousLoading ? " " : `${monthName(shiftMonth(shown, -1))}’s days did not load.`) : vs.same ? (
                  <>About the same as {monthName(shiftMonth(shown, -1))} by day {days}</>
                ) : (
                  <><b className={vs.diffCents < 0 ? "tone-good" : "tone-warn"}>{rupees(Math.abs(vs.diffCents))} {vs.diffCents < 0 ? "less" : "more"}</b> than {isCurrent ? "last month" : monthName(shiftMonth(shown, -1))} by day {days}</>
                )}
              </span>
              <Chev />
            </Link>
          </li>
          {isCurrent && (
            <li>
              {billsStatus === "error" ? (
                <div className="nd-col is-static">
                  <span className="nd-rk">Coming up</span>
                  <span className="nd-cv">Unavailable</span>
                  <span className="nd-rsub"><button type="button" className="nd-retry" onClick={onRetryBills}>Retry bills</button></span>
                </div>
              ) : (
                <Link className="nd-col" to="/bills">
                  <span className="nd-rk">Coming up</span>
                  <span className="nd-cv">{billsStatus === "loading" ? "…" : rupees(due.totalCents)}</span>
                  <span className="nd-rsub">{billsStatus === "loading" ? " " : next ? `${next.name}, ${rupees(next.cents)} ${when(next.date)}` : "Nothing due before month end. Enjoy it."}</span>
                  <span className="nd-rsub2">{billsStatus === "loading" ? " " : due.items.length ? `${due.items.length} ${due.items.length === 1 ? "item" : "items"} before month end` : "Bills and subscriptions all settled"}</span>
                  <Chev />
                </Link>
              )}
            </li>
          )}
          <li>
            <Link className="nd-col" to="/transactions">
              <span className="nd-rk">Money in</span>
              <span className="nd-cv">{data.receivedCents === 0 ? "None yet" : rupees(data.receivedCents)}</span>
              <span className="nd-rsub">{data.receivedCents === 0 ? "Income shows up once a payment lands." : kept >= 0 ? `${rupees(kept)} kept${isCurrent ? " so far" : ""}` : `${rupees(-kept)} ${isCurrent ? "short so far" : "more went out than came in"}`}</span>
              <span className="nd-rsub2">{data.receivedCents === 0 ? "Nothing to compare yet" : "Counted from received payments"}</span>
              <Chev />
            </Link>
          </li>
        </ul>
        {budgetStatus === "error" ? (
          <div className="nd-foot is-static"><span>Left to spend</span><button type="button" className="nd-retry" onClick={onRetryBudgets}>Retry budgets</button></div>
        ) : (
        <Link className="nd-foot" to="/budgets">
          <span>{lts === null ? "Left to spend" : !isCurrent ? (lts.over ? "Over by" : "Left over") : "Left to spend after bills"}</span>
          <b className={lts?.over ? "is-over" : ""}>{lts === null ? (budgetStatus === "loading" ? "…" : "Set a plan to see it") : `${rupees(Math.abs(lts.leftCents))}${lts.over && isCurrent ? " over" : ""}`}</b>
          <Chev />
        </Link>
        )}
      </div>

      {isCurrent && review > 0 && (
        <div className="nd-review">
          <p><b>{review === 1 ? "1 purchase to review." : `${review} purchases to review.`}</b> <span>Held out of your totals until you confirm.</span></p>
          <Link className="nd-btn is-primary" to="/transactions">Review</Link>
        </div>
      )}
    </section>
  );
}
