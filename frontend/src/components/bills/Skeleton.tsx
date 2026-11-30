// Loading: the title line, the two totals, the calendar and a list of grey rows, in the same places as the real page.
export function BillsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Getting your bills ready" data-testid="bills-skeleton">
      <span className="bl-sr">Getting your bills ready…</span>
      <div aria-hidden="true" className="bl-skwrap">
        <header className="bl-head"><span className="bl-sk" style={{ display: "block", height: 30, width: "min(260px,60%)" }} /></header>
        <div className="bl-tiles">
          <div className="bl-tile"><span className="bl-sk" style={{ display: "block", height: 62 }} /></div>
          <div className="bl-tile"><span className="bl-sk" style={{ display: "block", height: 62 }} /></div>
        </div>
        <div className="bl-g">
          <div className="bl-calc"><span className="bl-sk" style={{ display: "block", height: 300 }} /></div>
          <div className="bl-lst">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="bl-skrow">
                <span className="bl-sk" style={{ width: 40, height: 40, borderRadius: 12 }} />
                <span className="bl-sk-c"><span className="bl-sk" style={{ display: "block", height: 14, width: "46%" }} /><span className="bl-sk" style={{ display: "block", height: 11, width: "30%" }} /></span>
                <span className="bl-sk" style={{ width: 72, height: 16 }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
