import { useState, type CSSProperties } from "react";
import type { Transaction } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { maskAccountNumbers } from "../../utils/mask";
import { rupees } from "./greetingText";
import { daysIn, elapsed, monthName, type Day } from "./model";

// Days tab (decided 2026-11-26): one bar per day against the daily pace (the monthly plan / days
// in the month, or the daily average when no plan is set). Days above pace are orange. Hover or
// focus reads a day out; choosing one lists its purchases.
const WEEKDAY = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en", { weekday: "long", timeZone: "UTC" });
const shownVendor = (t: Transaction) => (t.source === "statement_import" ? maskAccountNumbers(t.vendorRaw) : t.vendorRaw);

export function PaceBars({ month, days, budget, transactions, error, transactionsError, onRetry }: { month: string; days?: Day[]; budget: number | null; transactions: Transaction[]; error: boolean; transactionsError: boolean; onRetry: () => void }) {
  const n = daysIn(month);
  const gone = elapsed(month);
  const spentOn = (d: number) => days?.find((x) => x.date === `${month}-${String(d).padStart(2, "0")}`)?.spentCents ?? 0;
  const total = Array.from({ length: gone }, (_, i) => spentOn(i + 1)).reduce((a, b) => a + b, 0);
  const pace = budget ? budget / n : gone ? total / gone : 0;
  const paceName = budget ? "daily pace" : "daily average";
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number>(Math.max(1, gone));
  const mon = monthName(month);

  if (error) return <div className="nd-panel"><button type="button" className="nd-retry" onClick={onRetry}>Retry day totals</button></div>;
  if (!days) return <div className="nd-panel"><p className="nd-muted">Loading daily totals…</p></div>;

  const max = Math.max(1, pace, ...Array.from({ length: gone }, (_, i) => spentOn(i + 1))) * 1.1;
  const above = Array.from({ length: gone }, (_, i) => spentOn(i + 1)).filter((v) => pace > 0 && v > pace).length;
  const iso = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const shown = hover ?? null;
  const dayRows = transactions.filter((t) => t.amount < 0 && t.date.slice(0, 10) === iso(picked));

  return (
    <div className="nd-panel nd-days">
      <h2 className="sr-only">Day by day</h2>
      <div className="nd-readout" aria-live="polite">
        {shown === null ? (
          <span>
            <span className="nd-v">{above} of {gone} {gone === 1 ? "day" : "days"}</span>{" "}
            <span className="nd-label">above your {paceName} of <b>{rupees(pace)}</b></span>
          </span>
        ) : (
          <>
            <span><span className="nd-v">{formatCents(spentOn(shown))}</span> <span className="nd-label">{WEEKDAY(iso(shown))} {shown} {mon}</span></span>
            <span className="nd-label">{pace > 0 && spentOn(shown) > pace ? <><b>{(spentOn(shown) / pace).toFixed(1)}×</b> your {paceName}</> : `within your ${paceName}`}</span>
          </>
        )}
      </div>
      <div className="nd-pbars" data-hi={shown ?? undefined} onPointerLeave={() => setHover(null)}>
        {Array.from({ length: n }, (_, i) => {
          const d = i + 1, future = d > gone, v = spentOn(d);
          return (
            <button
              key={d}
              type="button"
              className={`${future ? "is-future" : pace > 0 && v > pace ? "is-over" : ""}${d === picked ? " is-picked" : ""}${d === shown ? " is-on" : ""}`}
              style={{ "--h": future ? 0 : (v / max) * 100, "--k": i } as CSSProperties}
              disabled={future}
              aria-pressed={!future ? d === picked : undefined}
              aria-label={`${d} ${mon}${future ? ", still to come" : `: ${formatCents(v)} spent`}`}
              onPointerEnter={() => !future && setHover(d)}
              onFocus={() => setHover(d)}
              onBlur={() => setHover(null)}
              onClick={() => setPicked(d)}
            >
              <i />
            </button>
          );
        })}
        {pace > 0 && <span className="nd-pace" style={{ "--p": (pace / max) * 100 } as CSSProperties}><span>{paceName} {rupees(pace)}</span></span>}
      </div>
      <div className="nd-axis" aria-hidden="true"><span>1 {monthName(month, true)}</span><span>8</span><span>15</span><span>22</span><span>{n} {monthName(month, true)}</span></div>
      <div className="nd-legend" aria-hidden="true">
        <span><i className="k-over" />Above {paceName}</span><span><i className="k-in" />Within it</span><span><i className="k-pace" />{budget ? `Plan ÷ ${n} days` : "Average so far"}</span>
      </div>

      <div className="nd-day">
        <h3>{WEEKDAY(iso(picked))}, {picked} {mon}</h3>
        <p className="nd-label"><b>{formatCents(spentOn(picked))}</b> · {dayRows.length} {dayRows.length === 1 ? "purchase" : "purchases"}</p>
        {transactionsError ? (
          <p className="nd-muted">Purchase details unavailable. <button type="button" className="nd-retry" onClick={onRetry}>Retry purchase details</button></p>
        ) : dayRows.length ? (
          <ul className="nd-rows">
            {dayRows.map((t) => <li key={t.id}><span>{shownVendor(t)}<small>{t.category}</small></span><b>{formatCents(-t.amount)}</b></li>)}
          </ul>
        ) : (
          <p className="nd-muted">No recorded purchases on this day.</p>
        )}
      </div>

      <details className="ns-data-table">
        <summary>View day totals</summary>
        <table>
          <caption>Daily spending in {mon}</caption>
          <thead><tr><th>Day</th><th>Spent</th><th>Received</th></tr></thead>
          <tbody>{days.map((d) => <tr key={d.date}><th>{d.date}</th><td>{formatCents(d.spentCents)}</td><td>{formatCents(d.receivedCents)}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}
