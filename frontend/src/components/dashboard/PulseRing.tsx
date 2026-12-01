import { daysIn, elapsed } from "./model";
import { formatCents } from "../../utils/money";
export function PulseRing({
  spent,
  budget,
  month,
  basis = "of category budgets",
  emptyLabel = "Set a budget"
}: {
  spent: number;
  budget: number | null;
  month: string;
  basis?: string;
  emptyLabel?: string;
}) {
  const share = budget && budget > 0 ? spent / budget : null;
  return <div className="ns-pulse"><div className="ns-ring" role="img" aria-label={`${formatCents(spent)} spent; ${budget === null ? emptyLabel : `${formatCents(budget)} ${basis === "of larger month" ? "comparison ceiling" : "category budgets combined"}`}; ${elapsed(month)} of ${daysIn(month)} days elapsed`}>
    <svg viewBox="0 0 200 200" aria-hidden="true"><circle className="ns-ring-track" cx="100" cy="100" r="85" /><circle className="ns-ring-spend" cx="100" cy="100" r="85" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - Math.min(1, share ?? 0) * 100} /><circle className="ns-ring-track" cx="100" cy="100" r="70" /><circle className="ns-ring-time" cx="100" cy="100" r="70" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - elapsed(month) / daysIn(month) * 100} /></svg>
    <div><strong>{share === null ? "—" : `${Math.round(share * 100)}%`}</strong><small>{share === null ? emptyLabel : basis}</small></div></div><p><span><i />{basis === "of larger month" ? "Spend" : "In budgets"}</span><span><i />{elapsed(month)} / {daysIn(month)} days</span></p><table className="sr-only"><caption>Spending pulse for {month}</caption><tbody><tr><th>Spent in this ring</th><td>{formatCents(spent)}</td></tr><tr><th>{basis === "of larger month" ? "Larger month total" : "Monthly category budgets"}</th><td>{budget === null ? emptyLabel : formatCents(budget)}</td></tr><tr><th>Calendar days elapsed</th><td>{elapsed(month)} of {daysIn(month)}</td></tr></tbody></table></div>;
}
