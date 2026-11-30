import { BillArt, PlusIcon, Spot } from "./parts";
import { QUICK, rs, type Suggestion } from "./model";

// First run: nothing saved yet. Say what a bill does here, then quick picks and what we found in the payments.
export function FirstRun({ suggestions, busy, onQuick, onAdd, onSuggest }: {
  suggestions: Suggestion[];
  busy: boolean;
  onQuick: (vendor: string) => void;
  onAdd: () => void;
  onSuggest: (s: Suggestion) => void;
}) {
  return (
    <section className="bl-first" aria-label="Add your first bill">
      <div className="bl-first-l">
        <div className="bl-first-h">
          <Spot name="bills-due" />
          <div>
            <h2>Add your first bill</h2>
            <p>We email you before it’s due and show what’s still to pay this month. Nothing is paid from here; you tick it off yourself.</p>
          </div>
        </div>
        <p className="bl-sh">Start with one of these</p>
        <div className="bl-chips">
          {QUICK.map((q) => <button key={q} type="button" className="bl-chip" onClick={() => onQuick(q)}>{q}</button>)}
          <button type="button" className="bl-chip alt" onClick={onAdd}>Something else</button>
        </div>
      </div>
      {suggestions.length > 0 && (
        <div className="bl-first-s">
          <p className="bl-sh">From your transactions</p>
          <p className="bl-none">These repeat about every month. Add one and we’ll watch for the next payment.</p>
          <ul className="bl-sug-l">
            {suggestions.map((s) => (
              <li key={s.vendor}>
                <BillArt vendor={s.vendor} />
                <span className="bl-sm"><b>{s.vendor}</b><small>About {rs(s.amount)} · {s.around}</small></span>
                <button type="button" className="bl-btn sm" disabled={busy} aria-label={`Add ${s.vendor}`} onClick={() => onSuggest(s)}><PlusIcon /> Add</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="bl-state" role="alert">
      <Spot name="waiting-email" />
      <h2>We couldn’t load your bills</h2>
      <p>Nothing was lost. {message}</p>
      <button type="button" className="bl-btn primary" onClick={onRetry}>Try again</button>
    </section>
  );
}
