// What the page looks like while the first answer is on its way. Same shapes as the real page, nothing moving but the shimmer.
export function CaptureSkeleton() {
  return (
    <div data-testid="capture-skeleton" aria-busy="true" aria-label="Loading capture status" role="status">
      <div className="cp-band" aria-hidden="true">
        <div className="cp-facts">
          {[0, 1, 2].map((i) => (
            <div className="cp-stat" key={i}>
              <span className="cp-sk" style={{ width: "60%", height: 14 }} />
              <span className="cp-sk" style={{ width: "80%", height: 22, marginTop: 8 }} />
              <span className="cp-sk" style={{ width: "50%", height: 12, marginTop: 8 }} />
            </div>
          ))}
        </div>
      </div>
      <section className="cp-card cp-split" aria-hidden="true">
        <div className="cp-lp">
          <div className="cp-lhead"><span className="cp-sk" style={{ height: 44, borderRadius: 14 }} /></div>
          <div className="cp-list">
            {Array.from({ length: 7 }, (_, i) => (
              <div className="cp-skrow" key={i}>
                <span className="cp-sk" style={{ width: 34, height: 34, borderRadius: 10 }} />
                <span><span className="cp-sk" style={{ height: 14, width: "80%" }} /><span className="cp-sk" style={{ height: 12, width: "30%", marginTop: 6 }} /></span>
                <span className="cp-sk" style={{ height: 16, width: 60 }} />
              </div>
            ))}
          </div>
        </div>
        <aside className="cp-detail">
          <div className="cp-din">
            <span className="cp-sk" style={{ height: 132, borderRadius: 22 }} />
            {[0, 1, 2].map((i) => (
              <div className="cp-how" key={i}>
                <span className="cp-sk" style={{ width: 72, height: 72, borderRadius: 22 }} />
                <span><span className="cp-sk" style={{ height: 16, width: "40%" }} /><span className="cp-sk" style={{ height: 12, width: "90%", marginTop: 10 }} /><span className="cp-sk" style={{ height: 12, width: "70%", marginTop: 6 }} /></span>
              </div>
            ))}
          </div>
        </aside>
      </section>
    </div>
  );
}
