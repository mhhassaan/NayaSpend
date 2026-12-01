// Loading: the greeting line, the ruler band and three shelves of grey rows, in the same places as the real page.
const row = (i: number) => (
  <div key={i} className="bd-skrow">
    <span className="bd-sk" style={{ width: 40, height: 40, borderRadius: 12 }} />
    <span className="bd-sk" style={{ width: "62%", height: 15 }} />
    <span className="bd-sk" style={{ width: 64, height: 28 }} />
  </div>
);

export function ShelvesSkeleton() {
  return (
    <div className="bd-shelves" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <section key={i} className="bd-shelf">
          <header className="bd-sh-head"><span className="bd-sk" style={{ display: "block", height: 20, width: "50%" }} /></header>
          <div className="bd-sh-body">{[0, 1, 2].map(row)}</div>
        </section>
      ))}
    </div>
  );
}

export function BudgetsSkeleton({ withRuler = true }: { withRuler?: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-label="Getting your plans ready" data-testid="budgets-skeleton">
      <span className="bd-sr">Getting your plans ready…</span>
      <div aria-hidden="true">
        <header className="nd-head"><div className="nd-head-l"><span className="bd-sk" style={{ display: "block", height: 30, width: "min(560px,86%)" }} /></div></header>
        {withRuler && <div className="bd-band"><span className="bd-sk" style={{ display: "block", height: 72 }} /></div>}
        <ShelvesSkeleton />
      </div>
    </div>
  );
}
