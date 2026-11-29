import { useState } from "react";
import { monthName } from "../dashboard/model";
import { rs, type Suggestion } from "./model";
import { Spot, Tile } from "./parts";

// First run: no plans yet. Say what a plan is, suggest a few from the latest month with spending, one tap each.
export function FirstRun({ suggestions, onQuick, onPick }: { suggestions: { month: string; items: Suggestion[] } | null; onQuick: (s: Suggestion) => Promise<void>; onPick: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const quick = async (s: Suggestion) => {
    setBusy(s.category);
    try { await onQuick(s); } finally { setBusy(null); }
  };
  return (
    <section className="bd-card bd-first" aria-label="Make your first plan">
      <Spot name="empty-month" className="fart" />
      <div className="ftext">
        <h2>Make your first plan</h2>
        <p>A plan is a monthly limit for one category. We’ll email you at 80% and again at 100%. Nothing is ever blocked.</p>
      </div>
      {suggestions ? (
        <div className="bd-fsug">
          <p className="bd-sh">Based on what you spent in {monthName(suggestions.month)}</p>
          <ul>
            {suggestions.items.map((s) => (
              <li key={s.category}>
                <Tile category={s.category} />
                <span className="fm"><b>{s.category}</b><small>Spent {rs(s.last)} in {monthName(suggestions.month, true)}</small></span>
                <button type="button" className="bd-btn sm" disabled={busy !== null} aria-label={`Plan ${rs(s.suggested)} a month for ${s.category}`} onClick={() => void quick(s)}>
                  Plan {rs(s.suggested)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="bd-none">There’s no spending from earlier months to base a plan on yet.</p>}
      <button type="button" className="bd-btn primary" onClick={onPick}>Pick a category</button>
    </section>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="bd-card" role="alert">
      <div className="bd-errb">
        <Spot name="waiting-email" />
        <h2>We couldn’t load your budgets</h2>
        <p>Your plans are safe. {message}</p>
        <button type="button" className="bd-btn primary" onClick={onRetry}>Try again</button>
      </div>
    </section>
  );
}
