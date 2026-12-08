import { MerchantLogo } from "../MerchantLogo";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { SummaryStrip, type TabSummary } from "./TabStrip";
import type { Transaction } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { maskAccountNumbers } from "../../utils/mask";
import { byNewest } from "../transactions/model";
import { artSrc, categoryArt, type DetailTab } from "./model";

export const DETAIL_TABS: DetailTab[] = ["Everyday", "Categories", "Days", "Bills"];

// One lower area, four views. Switching is instant: people flip between these
// many times a visit, so the content swaps without an entrance.
const MORE_TO: Record<DetailTab, string> = { Everyday: "/transactions", Categories: "/budgets", Days: "/transactions", Bills: "/bills" };

export function DetailTabs({ tab, onTab, children, summaries }: { tab: DetailTab; onTab: (tab: DetailTab) => void; children: ReactNode; summaries?: Record<DetailTab, TabSummary> }) {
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
      <nav className="ns-detail-tabs nd-seg" role="tablist" aria-label="Month detail" onKeyDown={onKeyDown} style={{ "--i": DETAIL_TABS.indexOf(tab) } as CSSProperties}>
        <span className="nd-thumb" aria-hidden="true" />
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
      {summaries && <SummaryStrip tab={tab} summary={summaries[tab]} to={MORE_TO[tab]} />}
      <div id="detail-tab-panel" role="tabpanel" aria-labelledby={`detail-tab-${tab}`} className="ns-detail-stage">
        {children}
      </div>
    </section>
  );
}

// A statement's own description column can carry an account number verbatim; mask it like every other page does.
const shownVendor = (t: Transaction) => (t.source === "statement_import" ? maskAccountNumbers(t.vendorRaw) : t.vendorRaw);

const utcDay = (offset = 0) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

// Everyday tab (round 12 draft): today, yesterday and the days before, each day with its total,
// one row per purchase with its category art. The strip above carries the headline and "See all".
export function EverydayFeed({ transactions, error, loading, onRetry }: { transactions: Transaction[]; error: boolean; loading: boolean; onRetry: () => void }) {
  const rows = transactions.filter((t) => t.amount < 0).sort(byNewest);
  const today = utcDay(0);
  const yesterday = utcDay(1);
  const groups = [
    { label: "Today", rows: rows.filter((t) => t.date.slice(0, 10) === today) },
    { label: "Yesterday", rows: rows.filter((t) => t.date.slice(0, 10) === yesterday) },
    { label: "Earlier", rows: rows.filter((t) => t.date.slice(0, 10) < yesterday) },
  ]
    .map((g) => ({ ...g, rows: g.rows.slice(0, g.label === "Earlier" ? 5 : 6) }))
    .filter((g) => g.rows.length);
  const newest = rows[0]?.id;

  return (
    <div className="nd-panel nd-feed">
      <h2 className="sr-only">The everyday things.</h2>
      {error ? (
        <button type="button" className="nd-retry" onClick={onRetry}>Retry transactions</button>
      ) : loading ? (
        <p className="nd-muted">Loading transactions&hellip;</p>
      ) : groups.length === 0 ? (
        <p className="nd-muted">No purchases recorded in this month.</p>
      ) : (
        groups.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <div className="nd-day-h">
              <h3>{g.label}</h3>
              <span>{formatCents(g.rows.reduce((n, t) => n - t.amount, 0))}</span>
            </div>
            <ul className="nd-feed-rows">
              {g.rows.map((t) => (
                <li key={t.id} className={t.id === newest ? "ns-newest" : ""}>
                  <MerchantLogo fileId={t.logoFileId}><img src={artSrc(categoryArt(t.category))} alt="" /></MerchantLogo>
                  <span>
                    <b>{shownVendor(t)}</b>
                    <small>
                      {t.category}
                      {g.label === "Earlier" && <> &middot; <time dateTime={t.date}>{new Date(`${t.date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" })}</time></>}
                    </small>
                  </span>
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
