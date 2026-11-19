import type { Bill } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import type { Month } from "./model";

export type DetailTab = "Everyday" | "Categories" | "Days" | "Bills";

type Status = "loading" | "error" | "ready";

// Three quiet cards under the hero. Each one answers a question and opens the
// tab that has the detail; none of them carries a call to action of its own.
export function GlanceRow({
  data,
  budget,
  budgetSpent,
  budgetStatus,
  bills,
  billsStatus,
  onTab,
  onRetryBudgets,
  onRetryBills,
}: {
  data: Month;
  budget: number | null;
  budgetSpent: number;
  budgetStatus: Status;
  bills?: Bill[];
  billsStatus: Status;
  onTab: (tab: DetailTab) => void;
  onRetryBudgets: () => void;
  onRetryBills: () => void;
}) {
  const left = budget === null ? null : budget - budgetSpent;
  const next = bills && [...bills].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))[0];
  const planValue =
    left === null ? (budgetStatus === "error" ? "Unavailable" : budgetStatus === "loading" ? "Loading…" : "Not set") : formatCents(Math.abs(left));
  const fill = budget ? Math.min(1, budgetSpent / budget) : 0;

  return (
    <section className="ns-calm-glance" aria-label="At a glance">
      <div className="ns-glance-card">
        <button type="button" onClick={() => onTab("Categories")}>
          <small>{left !== null && left < 0 ? "Over the plan by" : "Left in the plan"}</small>
          <b>{planValue}</b>
          <span className={`ns-glance-meter ${left !== null && left < 0 ? "is-over" : ""}`} aria-hidden="true">
            <i style={{ transform: `scaleX(${fill})` }} />
          </span>
        </button>
        {budgetStatus === "error" && (
          <button type="button" className="ns-glance-retry" onClick={onRetryBudgets}>
            Retry budgets
          </button>
        )}
      </div>

      <div className="ns-glance-card">
        <button type="button" onClick={() => onTab("Bills")}>
          <small>{next ? `Next bill · due ${next.nextDueDate}` : "Next bill"}</small>
          <b>
            {billsStatus === "error"
              ? "Unavailable"
              : !bills
                ? "Loading…"
                : next
                  ? `${formatCents(next.expectedAmount)} due`
                  : "Nothing scheduled"}
          </b>
        </button>
        {billsStatus === "error" && (
          <button type="button" className="ns-glance-retry" onClick={onRetryBills}>
            Retry bills
          </button>
        )}
      </div>

      <div className="ns-glance-card">
        <button type="button" onClick={() => onTab("Everyday")}>
          <small>A little nudge</small>
          <b>
            {data.biggestPurchase
              ? `${data.biggestPurchase.vendorRaw} was your largest purchase`
              : "Small purchases count, too."}
          </b>
        </button>
      </div>
    </section>
  );
}
