import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Bill } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { FirstLoadMoney } from "./FirstLoadMoney";
import { rupees } from "./greetingText";
import { artSrc, daysIn, elapsed, monthName, type Month } from "./model";

type Status = "loading" | "error" | "ready";
const short = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

// The month summary (round 12 D3 layout): the month ruler on top, then the answer (what was
// spent), the plan bar, four labelled facts on one grid, and a review line when something waits.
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
  const pace = isCurrent && days >= 7 && data.spentCents > 0 ? Math.round((data.spentCents / days) * daysIn(shown)) : null;
  const today = new Date().toISOString().slice(0, 10);
  const next = bills && [...bills].filter((b) => b.nextDueDate >= today).sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))[0];
  const planText = budgetStatus === "error" ? "Unavailable" : budgetStatus === "loading" ? "Loading…" : "Not set";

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
            {isCurrent && (billsStatus === "error" ? (
              <button type="button" className="nd-retry" onClick={onRetryBills}>Retry bills</button>
            ) : next ? (
              <span>Next bill: <b>{next.vendor}, {short(next.nextDueDate)}</b></span>
            ) : null)}
          </div>
        </div>
      )}

      <div className="nd-facts nd-swap">
        <div className="nd-stat">
          <span className="nd-label">Plan used</span>
          <span className="nd-v">{used !== null ? `${used}%` : planText}</span>
          <span className="nd-s">
            {used !== null ? "of the monthly plan" : budgetStatus === "error" ? <button type="button" className="nd-retry" onClick={onRetryBudgets}>Retry budgets</button> : budgetStatus === "ready" ? <Link to="/budgets">Set a monthly plan</Link> : " "}
          </span>
        </div>
        <div className="nd-stat">
          <span className="nd-label">{left !== null && left < 0 ? "Over plan" : "Left in plan"}</span>
          <span className="nd-v">{left !== null ? formatCents(Math.abs(left)) : planText}</span>
          <span className="nd-s">{left === null ? " " : isCurrent ? "for the rest of the month" : left < 0 ? "the month went over" : "the month came in under"}</span>
        </div>
        <div className="nd-stat">
          <span className="nd-label">Received</span>
          <span className="nd-v">{formatCents(data.receivedCents)}</span>
          <span className="nd-s">{data.receivedCents === 0 ? "nothing recorded" : kept >= 0 ? `${formatCents(kept)} kept` : `${formatCents(-kept)} more went out`}</span>
        </div>
        <div className="nd-stat">
          <span className="nd-label">{isCurrent ? "Month-end pace" : "Month total"}</span>
          <span className="nd-v">{isCurrent ? (pace !== null ? formatCents(pace) : "Too early") : formatCents(data.spentCents)}</span>
          <span className={`nd-s${pace !== null && budget !== null && pace > budget ? " is-warn" : ""}`}>
            {isCurrent
              ? pace === null
                ? "after the first week"
                : budget !== null
                  ? `${formatCents(Math.abs(pace - budget))} ${pace > budget ? "above" : "under"} plan`
                  : `by ${daysIn(shown)} ${monthName(shown, true)}`
              : `across all ${daysIn(shown)} days`}
          </span>
        </div>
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
