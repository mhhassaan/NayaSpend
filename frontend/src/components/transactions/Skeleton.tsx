// Loading: the same shapes as the real page (header line, ruler band, list rows, detail block),
// with a soft shimmer that stops under reduced motion.
export function TransactionsSkeleton() {
  return (
    <div className="tx-skel" role="status" aria-label="Loading your purchases" data-testid="transactions-skeleton">
      <span className="tx-sr">Loading your purchases…</span>
      <div className="tx-sk-band" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => <span key={i} className="tx-sk tx-sk-month" />)}
      </div>
      <div className="tx-card tx-split" aria-hidden="true">
        <div className="tx-lp">
          <div className="tx-lhead">
            <span className="tx-sk tx-sk-search" />
            <span className="tx-sk tx-sk-line" style={{ width: "46%", marginTop: 12 }} />
          </div>
          <div className="tx-list">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="tx-sk-row">
                <span className="tx-sk tx-sk-art" />
                <span className="tx-sk-col">
                  <span className="tx-sk tx-sk-line" style={{ width: `${62 - (i % 3) * 12}%` }} />
                  <span className="tx-sk tx-sk-line tx-sk-thin" style={{ width: `${34 + (i % 2) * 10}%` }} />
                </span>
                <span className="tx-sk tx-sk-line" style={{ width: 64 }} />
              </div>
            ))}
          </div>
        </div>
        <div className="tx-detail">
          <div className="tx-din">
            <div className="tx-sk-head">
              <span className="tx-sk tx-sk-art tx-sk-big" />
              <span className="tx-sk-col">
                <span className="tx-sk tx-sk-line tx-sk-thin" style={{ width: 80 }} />
                <span className="tx-sk tx-sk-line" style={{ width: "70%", height: 20 }} />
              </span>
            </div>
            <span className="tx-sk tx-sk-line" style={{ width: 200, height: 40, marginTop: 20 }} />
            <span className="tx-sk tx-sk-line tx-sk-thin" style={{ width: 150, marginTop: 14 }} />
            <div className="tx-sk-chips">{Array.from({ length: 6 }, (_, i) => <span key={i} className="tx-sk tx-sk-chip" />)}</div>
            <div className="tx-sk-ctx">
              <span className="tx-sk tx-sk-block" />
              <span className="tx-sk tx-sk-block" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
