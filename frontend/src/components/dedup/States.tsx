import { AlertIcon, CheckIcon } from "./parts";
import { plural, rs } from "./model";

// Loading, load error and "all clear", in the same card language as the ledger.

export function DedupSkeleton() {
  const group = (rows: number) => (
    <div className="dd-card dd-skcard">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="dd-skr">
          <span className="dd-sk" style={{ width: 40, height: 40, borderRadius: 12 }} />
          <span className="dd-sk-c"><span className="dd-sk" style={{ display: "block", height: 14, width: "46%" }} /><span className="dd-sk" style={{ display: "block", height: 11, width: "30%" }} /></span>
          <span className="dd-sk" style={{ width: 72, height: 16 }} />
        </div>
      ))}
    </div>
  );
  return (
    <div role="status" aria-busy="true" aria-label="Getting your pairs ready" data-testid="dedup-skeleton">
      <span className="dd-sr">Getting your pairs ready…</span>
      <div aria-hidden="true" className="dd-skwrap">
        <header className="dd-head"><span className="dd-sk" style={{ display: "block", height: 30, width: "min(280px,60%)" }} /></header>
        {group(3)}
        {group(4)}
      </div>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="dd-card dd-state" role="alert">
      <span className="dd-badge bad"><AlertIcon /></span>
      <h2>We couldn’t load your pairs</h2>
      <p>Nothing was changed. {message}</p>
      <button type="button" className="dd-btn primary" onClick={onRetry}>Try again</button>
    </section>
  );
}

/** No pair is waiting. If you settled some on this visit, say what it did to your totals. */
export function AllClear({ settled, spent, got }: { settled: number; spent: number; got: number }) {
  return (
    <section className="dd-card dd-allclear" aria-labelledby="dd-ac-h">
      <span className="dd-badge" aria-hidden="true"><CheckIcon size={34} weight={2.6} /></span>
      <div className="dd-ac-t">
        <h2 id="dd-ac-h">{settled ? "All settled" : "Nothing to review"}</h2>
        {settled > 0 ? (
          <p>
            You settled {plural(settled, "pair", "pairs")}.
            {spent > 0 && ` ${rs(spent)} no longer counts twice in your spending.`}
            {got > 0 && ` ${rs(got)} of money in no longer counts twice.`}
            {spent === 0 && got === 0 && " Both entries stay on every pair."}
          </p>
        ) : <p>No payment looks like it was captured twice. When an email and a statement line match, they’ll wait here for you.</p>}
        {settled > 0 && <p className="dd-none">New pairs will wait here when an email and a statement line match.</p>}
      </div>
    </section>
  );
}

export function HowWeFind() {
  return (
    <details className="dd-how">
      <summary>How we find these</summary>
      <div className="dd-hw">
        <p>We compare each <b>NayaPay email</b> with each <b>statement line</b>. They are paired when the <b>amount is exactly the same</b>, the dates are <b>within 3 days</b> and the merchant names look alike. We only suggest; nothing changes until you choose.</p>
        <p>We don’t compare two emails with each other, and refunds or payments split across lines are not paired, because their amounts differ.</p>
      </div>
    </details>
  );
}
