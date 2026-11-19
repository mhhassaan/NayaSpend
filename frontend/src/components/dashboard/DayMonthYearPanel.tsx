import { useState } from "react";
import type { Transaction } from "../../types/transaction";
import { type Month, type Day, monthName, elapsed } from "./model";
import { formatCents } from "../../utils/money";
export function DayMonthYearPanel({
  month,
  days,
  history,
  years,
  transactions,
  dailyError,
  historyError,
  yearsError,
  transactionsError,
  transactionsLoading,
  onRetry,
  onMonth
}: {
  month: string;
  days?: Day[];
  history?: Month[];
  years?: {
    year: string;
    spentCents: number;
    receivedCents: number;
  }[];
  transactions: Transaction[];
  dailyError: boolean;
  historyError: boolean;
  yearsError: boolean;
  transactionsError: boolean;
  transactionsLoading: boolean;
  onRetry: () => void;
  onMonth: (m: string) => void;
}) {
  const [view, setView] = useState("Day");
  const [day, setDay] = useState(Math.max(1, elapsed(month)));
  const selected = `${month}-${String(day).padStart(2, "0")}`;
  const running = days?.filter(d => d.date <= selected).reduce((s, d) => s + d.spentCents, 0) ?? 0;
  const entries = view === "Year" ? years?.map(y => ({
    key: y.year,
    label: y.year,
    spent: y.spentCents,
    received: y.receivedCents
  })) : history?.filter(m => m.month.startsWith(month.slice(0, 4))).map(m => ({
    key: m.month,
    label: monthName(m.month, true),
    spent: m.spentCents,
    received: m.receivedCents
  }));
  const tableRows = view === "Day" ? days?.map(d => ({
    key: d.date,
    label: d.date,
    spent: d.spentCents,
    received: d.receivedCents
  })) : entries;
  const max = Math.max(1, ...(entries ?? []).map(e => e.spent));
  return <section className="ns-card ns-period"><div className="ns-segmented" role="tablist" aria-label="Spending period">{["Day", "Month", "Year"].map(v => <button role="tab" aria-selected={view === v} tabIndex={view === v ? 0 : -1} key={v} onClick={() => setView(v)} onKeyDown={e => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const all = ["Day", "Month", "Year"];
          const next = all[(all.indexOf(v) + (e.key === "ArrowRight" ? 1 : 2)) % 3];
          setView(next);
          (e.currentTarget.parentElement?.children[all.indexOf(next)] as HTMLElement)?.focus();
        }
      }}>{v}</button>)}</div><div role="tabpanel" tabIndex={0} aria-label={`${view} spending`}><h2>{view === "Day" ? "A day at a time" : view === "Month" ? `${month.slice(0, 4)}, month by month` : "The bigger picture"}</h2><p>{view === "Day" ? "Choose a day to see its purchases." : view === "Month" ? "Tap a month to open its dashboard." : "Recorded annual totals · current year is partial."}</p>
 {(view === "Day" ? dailyError : view === "Month" ? historyError : yearsError) ? <button onClick={onRetry}>Retry {view.toLowerCase()} totals</button> : view === "Day" ? <>{!days ? <p>Loading daily totals…</p> : <><div className="ns-calendar">{days.map((d, i) => <button key={d.date} className={d.date === selected ? "is-selected" : ""} aria-label={`${d.date}: ${formatCents(d.spentCents)} spent, ${d.count} transactions`} aria-pressed={d.date === selected} onClick={() => setDay(i + 1)}><span>{i + 1}</span><i style={{
                opacity: d.spentCents ? 1 : .15,
                transform: `scaleX(${d.spentCents ? Math.max(.15, d.spentCents / Math.max(1, ...days.map(d => d.spentCents))) : 1})`
              }} /></button>)}</div><div className="ns-day-detail"><strong>{day} {monthName(month)} · {formatCents(days.find(d => d.date === selected)?.spentCents ?? 0)} spent</strong><p>Running month total: {formatCents(running)}</p>{transactionsError ? <p>Purchase details unavailable. <button onClick={onRetry}>Retry purchase details</button></p> : transactionsLoading ? <p>Loading purchase details…</p> : transactions.filter(t => t.date.slice(0, 10) === selected).length ? transactions.filter(t => t.date.slice(0, 10) === selected).map(t => <div className="ns-day-transaction" key={t.id}><span>{t.vendorRaw}</span><strong>{t.amount > 0 ? "+" : "−"}{formatCents(Math.abs(t.amount))}</strong></div>) : <p>No recorded transactions on this day.</p>}</div></>}</> : !entries ? <p>Loading totals…</p> : !entries.length || entries.every(e => e.spent === 0) ? <p className="ns-calm">No recorded history yet.</p> : <div className={`ns-columns ${view === "Year" ? "ns-years" : ""}`}>{entries.map(e => <button key={e.key} onClick={() => onMonth(view === "Year" ? `${e.key}-01` : e.key)} aria-label={`${e.label}: ${formatCents(e.spent)} spent`}><span className="ns-column-track"><i style={{
              transform: `scaleY(${e.spent / max})`
            }} /></span><strong>{e.label}</strong><small>{formatCents(e.spent)}</small></button>)}</div>}
 {tableRows && <details className="ns-data-table"><summary>View period data</summary><table><caption>{view} totals in rupees</caption><thead><tr><th>Period</th><th>Spent</th><th>Received</th></tr></thead><tbody>{tableRows.map(row => <tr key={row.key}><th>{row.label}</th><td>{formatCents(row.spent)}</td><td>{formatCents(row.received)}</td></tr>)}</tbody></table></details>}
 </div></section>;
}
