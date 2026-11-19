import { DonutGraphic } from "./DonutGraphic";
import { useState } from "react";
import type { Budget } from "../../types/transaction";
import { colors, budgetState, type Month } from "./model";
import { formatCents } from "../../utils/money";
import { Expand } from "./Expand";
export function CategoryDonut({
  data,
  budgets,
  budgetsStatus
}: {
  data: Month;
  budgets: Budget[];
  budgetsStatus: "loading" | "error" | "ready";
}) {
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const cats = [...data.byCategory].sort((a, b) => b.totalCents - a.totalCents);
  return <section className="ns-card ns-categories"><h2>Where it went</h2><p>Every category, a piece of your month.</p>{data.spentCents > 0 ? <DonutGraphic categories={cats} total={data.spentCents} active={active} hover={hover ?? active} onHover={setHover} onSelect={category => setActive(active === category ? null : category)} /> : <p className="ns-calm">No spending recorded yet for this month.</p>}
 <div className="ns-category-list">{cats.map((c, i) => {
        const b = budgets.find(b => b.category === c.category);
        return <div key={c.category} className={hover === c.category || active === c.category ? "is-highlighted" : ""}><button className="ns-category-row" aria-expanded={active === c.category} onMouseEnter={() => setHover(c.category)} onMouseLeave={() => setHover(null)} onClick={() => setActive(active === c.category ? null : c.category)}><span className="ns-swatch" style={{
              background: colors[i % colors.length]
            }} /><span><strong>{c.category}</strong><small>{b ? budgetState(c.totalCents, b.limitAmount) : budgetsStatus === "error" ? "Budget status unavailable" : budgetsStatus === "loading" ? "Loading budget status…" : "No monthly budget"}</small></span><span><strong>{formatCents(c.totalCents)}</strong><small>{Math.round(c.totalCents / data.spentCents * 100)}%</small></span><span aria-hidden="true">{active === c.category ? "−" : "+"}</span></button><Expand open={active === c.category}><p>{c.category} accounts for {Math.round(c.totalCents / data.spentCents * 100)}% of recorded outflows. {b ? `${formatCents(Math.abs(b.limitAmount - c.totalCents))} ${c.totalCents > b.limitAmount ? "over" : "remaining in"} your ${formatCents(b.limitAmount)} monthly limit.` : budgetsStatus !== "ready" ? "Budget details are not available yet." : "Set a monthly budget for this category to track a limit."}</p></Expand></div>;
      })}</div>
 <details className="ns-data-table"><summary>View chart data</summary><table><caption>Recorded outflows by category</caption><thead><tr><th>Category</th><th>Spent</th><th>Share</th></tr></thead><tbody>{cats.map(c => <tr key={c.category}><th>{c.category}</th><td>{formatCents(c.totalCents)}</td><td>{Math.round(c.totalCents / data.spentCents * 100)}%</td></tr>)}</tbody></table></details></section>;
}
