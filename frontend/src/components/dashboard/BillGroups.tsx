import { Link } from "react-router-dom";
import type { Bill } from "../../types/transaction";
import { formatCents } from "../../utils/money";
import { MerchantMark } from "../MerchantMark";

// Bills tab (decided 2026-11-26): upcoming reminders grouped by when they fall due, each group
// with its total. Reminders whose date has passed get their own group, because NayaSpend can't
// yet tell whether they were paid.
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (d: number) => (d < 0 ? `${-d} ${d === -1 ? "day" : "days"} ago` : d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);

export function BillGroups({ bills, error, onRetry }: { bills?: Bill[]; error: boolean; onRetry: () => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const head = (
    <div className="nd-panel-head">
      <h2>What’s coming up</h2>
      <Link to="/bills">Manage bills</Link>
    </div>
  );
  if (error) return <div className="nd-panel">{head}<button type="button" className="nd-retry" onClick={onRetry}>Retry bills</button></div>;
  if (!bills) return <div className="nd-panel">{head}<p className="nd-muted">Loading bills…</p></div>;
  if (!bills.length) return <div className="nd-panel">{head}<p className="nd-muted">Add a recurring bill and its next due date.</p></div>;

  const rows = [...bills].map((b) => ({ b, d: dayDiff(today, b.nextDueDate.slice(0, 10)) })).sort((a, b) => a.d - b.d);
  const groups = [
    { title: "This week", list: rows.filter((r) => r.d >= 0 && r.d <= 7), first: true },
    { title: "Next two weeks", list: rows.filter((r) => r.d > 7 && r.d <= 21) },
    { title: "Later", list: rows.filter((r) => r.d > 21) },
  ];
  const passed = rows.filter((r) => r.d < 0);
  const sum = (l: typeof rows) => l.reduce((n, r) => n + r.b.expectedAmount, 0);
  const row = ({ b, d }: (typeof rows)[number]) => (
    <li key={b.id}>
      <MerchantMark name={b.vendor} />
      <span><strong>{b.vendor}</strong><small><time dateTime={b.nextDueDate}>{short(b.nextDueDate.slice(0, 10))}</time></small></span>
      <span className="nd-amt"><strong>{formatCents(b.expectedAmount)}</strong><span className={`nd-when${d >= 0 && d <= 3 ? " is-soon" : d < 0 ? " is-passed" : ""}`}>{when(d)}</span></span>
    </li>
  );

  return (
    <div className="nd-panel">
      {head}
      <div className="nd-groups">
        {groups.map((g) => (
          <section key={g.title} className={`nd-grp${g.first ? " is-first" : ""}`} aria-label={g.title}>
            <h3>{g.title}</h3>
            <p className="nd-tot">{g.list.length ? formatCents(sum(g.list)) : "Nothing due"}</p>
            {g.list.length > 0 && <ul className="nd-bill-rows">{g.list.map(row)}</ul>}
          </section>
        ))}
      </div>
      {passed.length > 0 && (
        <details className="nd-passed">
          <summary>Date passed · {passed.length} {passed.length === 1 ? "reminder" : "reminders"}, {formatCents(sum(passed))}</summary>
          <ul className="nd-bill-rows">{passed.map(row)}</ul>
        </details>
      )}
      <p className="nd-muted nd-note">These are reminders, not confirmed payments. A bill counts as spending once you record or capture the payment.</p>
    </div>
  );
}
