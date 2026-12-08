import { useState, type CSSProperties } from "react";
import type { Budget } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { rupees } from "./greetingText";
import type { Month } from "./model";
import { CatIcon } from "../categories/icons";
import { lookOf, useCategoryLooks } from "../categories/registry";

// Categories tab (decided 2026-11-26, round 12 C1): a compact donut of where the money went,
// with a legend that carries each category's progress against its plan. Hovering or focusing a
// slice or a row dims the others and the donut's centre reads that category out.
const R = 80;
const C = 2 * Math.PI * R;
const GAP = 2.5;
const pct = (a: number, b: number) => Math.round((a / b) * 100);

export function CategoryDonut({ data, budgets, budgetsStatus }: { data: Month; budgets: Budget[]; budgetsStatus: "loading" | "error" | "ready" }) {
  const [hi, setHi] = useState<number | null>(null);
  useCategoryLooks();
  const cats = [...data.byCategory].filter((c) => c.totalCents > 0).sort((a, b) => b.totalCents - a.totalCents);
  const total = cats.reduce((n, c) => n + c.totalCents, 0);
  const planOf = (category: string) => budgets.find((b) => b.category === category)?.limitAmount ?? null;
  const overCount = cats.filter((c) => { const p = planOf(c.category); return p !== null && c.totalCents > p; }).length;

  if (!total) return <div className="nd-panel"><p className="nd-muted">No spending recorded yet for this month.</p></div>;

  let at = 0;
  const segs = cats.map((c, i) => {
    const len = (c.totalCents / total) * C;
    const s = { c, i, len, offset: at };
    at += len;
    return s;
  });
  // Built-in and custom categories keep their own colour; older free-text ones take the next colour in turn.
  const color = (i: number) => { const look = lookOf(cats[i].category); return look.known ? `var(--nd-${look.color})` : `var(--nd-c${(i % 7) + 1})`; };
  const focused = hi === null ? null : cats[hi];
  const focusedPlan = focused ? planOf(focused.category) : null;
  const planNote = budgetsStatus === "error" ? "plans unavailable" : budgetsStatus === "loading" ? "loading plans…" : overCount ? `${overCount} ${overCount === 1 ? "category" : "categories"} over plan` : budgets.length ? "all within plan" : "no plans set";

  return (
    <div className="nd-panel">
      <h2 className="sr-only">Where it went</h2>
      <div className="nd-cats" data-hi={hi ?? undefined}>
        <div className="nd-donut">
          <svg viewBox="0 0 200 200" role="img" aria-label={`Spending by category: ${formatCents(total)} across ${cats.length} categories`}>
            {segs.map(({ c, i, len, offset }) => (
              <circle
                key={c.category}
                className={`nd-slice${hi === i ? " is-on" : ""}`}
                cx="100"
                cy="100"
                r={R}
                style={{ "--c": color(i), "--i": i, strokeDasharray: `${Math.max(0.5, len - GAP)} 600`, strokeDashoffset: -offset } as CSSProperties}
                onPointerEnter={() => setHi(i)}
                onPointerLeave={() => setHi(null)}
              />
            ))}
          </svg>
          <div className="nd-mid" aria-live="polite">
            {focused ? (
              <>
                <span className="nd-label">{focused.category}</span>
                <span className="nd-mid-v">{rupees(focused.totalCents)}</span>
                <span className={`nd-mid-s${focusedPlan !== null && focused.totalCents > focusedPlan ? " is-warn" : ""}`}>{focusedPlan !== null ? `${pct(focused.totalCents, focusedPlan)}% of plan` : `${pct(focused.totalCents, total)}% of spending`}</span>
              </>
            ) : (
              <>
                <span className="nd-label">Spent in {cats.length} {cats.length === 1 ? "category" : "categories"}</span>
                <span className="nd-mid-v">{rupees(total)}</span>
                <span className={`nd-mid-s${overCount ? " is-warn" : ""}`}>{planNote}</span>
              </>
            )}
          </div>
        </div>
        <div className="nd-legend-list">
          {cats.map((c, i) => {
            const p = planOf(c.category);
            return (
              <button
                key={c.category}
                type="button"
                className={`nd-lg${hi === i ? " is-on" : ""}`}
                style={{ "--c": color(i) } as CSSProperties}
                onPointerEnter={() => setHi(i)}
                onPointerLeave={() => setHi(null)}
                onFocus={() => setHi(i)}
                onBlur={() => setHi(null)}
              >
                {lookOf(c.category).custom ? <span className="nd-dot nd-dot-i"><CatIcon name={lookOf(c.category).icon} size={14} /></span> : <span className="nd-dot" />}
                <b>{c.category}</b>
                <span className="nd-lg-amt">{formatCents(c.totalCents)}</span>
                {p !== null && <span className="nd-mini" style={{ "--p": Math.min(100, pct(c.totalCents, p)) } as CSSProperties}><i /></span>}
                <span className="nd-lg-sub">
                  <span>{p !== null ? `${pct(c.totalCents, p)}% of ${rupees(p)}` : `${pct(c.totalCents, total)}% of spending`}</span>
                  {p === null ? <span>{budgetsStatus === "ready" ? "not in a plan" : budgetsStatus === "error" ? "plan unavailable" : "loading plan…"}</span> : c.totalCents > p ? <span className="is-warn">{formatCents(c.totalCents - p)} over</span> : <span>{formatCents(p - c.totalCents)} left</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <details className="ns-data-table">
        <summary>View chart data</summary>
        <table>
          <caption>Recorded outflows by category</caption>
          <thead><tr><th>Category</th><th>Spent</th><th>Share</th><th>Plan</th></tr></thead>
          <tbody>{cats.map((c) => { const p = planOf(c.category); return <tr key={c.category}><th>{c.category}</th><td>{formatCents(c.totalCents)}</td><td>{pct(c.totalCents, total)}%</td><td>{p !== null ? formatCents(p) : "—"}</td></tr>; })}</tbody>
        </table>
      </details>
    </div>
  );
}
