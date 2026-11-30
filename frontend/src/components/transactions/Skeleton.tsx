// Loading: the same shapes as the real page (header line, ruler band, the "need you" strip, search, ledger rows),
// with a soft shimmer that stops under reduced motion.
export function TransactionsSkeleton() {
  return (
    <div className="tx-skel" role="status" aria-label="Loading your purchases" data-testid="transactions-skeleton">
      <span className="tx-sr">Loading your purchases…</span>
      <div className="tx-sk-band" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => <span key={i} className="tx-sk tx-sk-month" />)}
      </div>
      <span className="tx-sk tx-sk-strip" aria-hidden="true" />
      <div className="tx-card" aria-hidden="true">
        <div className="tx-lp">
          <div className="tx-lhead">
            <span className="tx-sk tx-sk-search" />
          </div>
          <div className="tx-list">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="tx-sk-row">
                <span className="tx-sk tx-sk-art" />
                <span className="tx-sk-col">
                  <span className="tx-sk tx-sk-line" style={{ width: `${62 - (i % 3) * 12}%` }} />
                  <span className="tx-sk tx-sk-line tx-sk-thin" style={{ width: `${34 + (i % 2) * 10}%` }} />
                </span>
                <span className="tx-sk tx-sk-line" style={{ width: 72 }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
