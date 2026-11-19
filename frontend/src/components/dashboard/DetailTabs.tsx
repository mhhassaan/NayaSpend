import type { KeyboardEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Bill, Transaction } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { MerchantMark } from "../MerchantMark";
import type { DetailTab } from "./GlanceRow";

export const DETAIL_TABS: DetailTab[] = ["Everyday", "Categories", "Days", "Bills"];

// One lower area, four views. Switching is instant: people flip between these
// many times a visit, so the content swaps without an entrance.
export function DetailTabs({ tab, onTab, children }: { tab: DetailTab; onTab: (tab: DetailTab) => void; children: ReactNode }) {
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const i = DETAIL_TABS.indexOf(tab);
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % DETAIL_TABS.length;
    else if (e.key === "ArrowLeft") next = (i + DETAIL_TABS.length - 1) % DETAIL_TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = DETAIL_TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    onTab(DETAIL_TABS[next]);
    requestAnimationFrame(() => document.getElementById(`detail-tab-${DETAIL_TABS[next!]}`)?.focus());
  }
  return (
    <section className="ns-calm-tabs">
      <nav className="ns-detail-tabs" role="tablist" aria-label="Month detail" onKeyDown={onKeyDown}>
        {DETAIL_TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`detail-tab-${t}`}
            aria-controls="detail-tab-panel"
            aria-selected={tab === t}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => onTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      <div id="detail-tab-panel" role="tabpanel" aria-labelledby={`detail-tab-${tab}`} className="ns-detail-stage">
        {children}
      </div>
    </section>
  );
}

const utcDay = (offset = 0) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

// Today, yesterday and the days before -- the purchases of the last few days.
export function EverydayFeed({ transactions, error, loading, onRetry }: { transactions: Transaction[]; error: boolean; loading: boolean; onRetry: () => void }) {
  const rows = transactions.filter((t) => t.amount < 0).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const today = utcDay(0);
  const yesterday = utcDay(1);
  const groups = [
    { label: "Today", rows: rows.filter((t) => t.date.slice(0, 10) === today), total: true },
    { label: "Yesterday", rows: rows.filter((t) => t.date.slice(0, 10) === yesterday), total: true },
    { label: "Earlier", rows: rows.filter((t) => t.date.slice(0, 10) < yesterday), total: false },
  ]
    .map((g) => ({ ...g, rows: g.rows.slice(0, g.label === "Earlier" ? 5 : 6) }))
    .filter((g) => g.rows.length);
  const newest = rows[0]?.id;

  return (
    <div className="ns-feed">
      <div className="ns-row">
        <h2>The everyday things.</h2>
        <Link to="/transactions">View all</Link>
      </div>
      {error ? (
        <button type="button" onClick={onRetry}>Retry transactions</button>
      ) : loading ? (
        <p>Loading transactions&hellip;</p>
      ) : groups.length === 0 ? (
        <p className="ns-calm">No purchases recorded in this month.</p>
      ) : (
        groups.map((g) => (
          <section key={g.label} aria-label={g.label} className="ns-feed-group">
            <div className="ns-feed-head">
              <h3>{g.label}</h3>
              {g.total && <span>{formatCents(g.rows.reduce((n, t) => n - t.amount, 0))}</span>}
            </div>
            <ul>
              {g.rows.map((t) => (
                <li key={t.id} className={t.id === newest ? "ns-newest" : ""}>
                  <MerchantMark name={t.vendorRaw} />
                  <div>
                    <strong>{t.vendorRaw}</strong>
                    <small>
                      {t.category} &middot; <time dateTime={t.date}>{g.label === "Earlier" ? new Date(`${t.date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" }) : g.label}</time>
                    </small>
                  </div>
                  <strong>{formatCents(-t.amount)}</strong>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export function BillsPanel({ bills, error, onRetry }: { bills?: Bill[]; error: boolean; onRetry: () => void }) {
  const sorted = bills && [...bills].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  const todayIso = utcDay(0);
  return (
    <div className="ns-feed">
      <div className="ns-row">
        <h2>What&rsquo;s coming up.</h2>
        <Link to="/bills">Manage bills</Link>
      </div>
      {error ? (
        <button type="button" onClick={onRetry}>Retry bills</button>
      ) : !sorted ? (
        <p>Loading bills&hellip;</p>
      ) : sorted.length === 0 ? (
        <p className="ns-calm">Add a recurring bill and its next due date.</p>
      ) : (
        <>
          <ul className="ns-bill-list">
            {sorted.map((b) => (
              <li key={b.id}>
                <MerchantMark name={b.vendor} />
                <div>
                  <strong>{b.vendor}</strong>
                  <small>
                    Due <time dateTime={b.nextDueDate}>{b.nextDueDate}</time>
                    {b.nextDueDate < todayIso ? " · this date has passed" : ""}
                  </small>
                </div>
                <strong>{formatCents(b.expectedAmount)}</strong>
              </li>
            ))}
          </ul>
          <p className="ns-calm">These are reminders, not confirmed payments. A bill counts as spending once you record or capture the payment.</p>
        </>
      )}
    </div>
  );
}
