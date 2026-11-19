import { FirstLoadMoney } from "./FirstLoadMoney";
import { MonthRail } from "./MonthRail";
import { artSrc, daysIn, elapsed, currentMonth, monthName, type Month } from "./model";
import { formatCents } from "../../utils/money";

// The calm dashboard hero: one sentence, one figure, one line of context.
// Everything else lives in the three glance cards and the tabs below it.
export function CalmHero({
  data,
  previous,
  budget,
  budgetSpent,
  month,
  onMonth,
  updating,
}: {
  data: Month;
  previous?: Month;
  budget: number | null;
  budgetSpent: number;
  month: string;
  onMonth: (m: string) => void;
  updating: boolean;
}) {
  const shown = data.month;
  const isCurrent = shown === currentMonth();
  const left = budget === null ? null : budget - budgetSpent;
  const delta = previous?.spentCents ? ((data.spentCents - previous.spentCents) / previous.spentCents) * 100 : null;
  const days = elapsed(shown);
  const used = budget ? Math.round((budgetSpent / budget) * 100) : null;
  const net = data.receivedCents - data.spentCents;

  const sentence =
    left !== null && budget && left < 0
      ? "Your plan can use a small adjustment."
      : left !== null && budget && left < budget * 0.1
        ? "Your plan is close to its limit."
        : left !== null && budget
          ? `${monthName(shown)} has room for what’s next.`
          : `${monthName(shown)}, in rupees.`;

  return (
    <section className="ns-calm-hero" aria-label="Monthly spending overview">
      <div className="ns-calm-hero-main" aria-busy={updating}>
        <div className="ns-calm-hero-copy">
          <h2>{sentence}</h2>
          <p className="ns-amount ns-calm-amount">
            <FirstLoadMoney cents={data.spentCents} />
          </p>
          <p className="ns-calm-spent">
            spent
            {delta !== null && (
              <>
                {" "}
                &middot; {Math.abs(delta).toFixed(0)}% {delta > 0 ? "more" : "less"} than {monthName(previous!.month)}
              </>
            )}
            .
          </p>
          <p className="ns-calm-support">
            {days ? `Days 1–${days}${isCurrent ? "" : ` of ${daysIn(shown)}`}` : "No days elapsed yet"}
            {used !== null ? ` · ${used}% of the monthly plan used` : ""}
            {data.receivedCents > 0 ? ` · ${formatCents(data.receivedCents)} received${net >= 0 ? `, ${formatCents(net)} kept` : ""}` : ""}
            {isCurrent && days >= 7 && data.spentCents > 0 ? ` · on pace for ${formatCents((data.spentCents / days) * daysIn(shown))} by month end` : ""}
          </p>
        </div>
        <img className="ns-calm-art" src={artSrc("kept-savings")} alt="" />
      </div>
      {updating && (
        <p className="ns-updating" role="status">
          Loading {monthName(month)}&hellip;
        </p>
      )}
      <MonthRail month={month} onChange={onMonth} />
    </section>
  );
}
