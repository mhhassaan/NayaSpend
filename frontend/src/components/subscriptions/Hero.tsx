import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { asset, kOf, iconName } from "./art";
import { Calendar } from "./Calendar";
import { monthly, monthlyTotal, num, plural, rs, short, type Cal, type Row, type View } from "./model";
import type { ScanState } from "./useScan";

// The hero card: the NayaPay card with the services charged to it, what they cost, and (below) the next 30 days.

const NOTE: Partial<Record<View, string>> = {
  filled: "Charged to this card", disconnected: "Nothing charged to it yet", nothing: "Nothing charged to it yet",
  allended: "Nothing charged to it now", scanning: "Filling up as we find things",
};

function Stack({ subs }: { subs: Row[] }) {
  const sorted = [...subs].sort((a, b) => monthly(b) - monthly(a));
  if (!sorted.length) return <div className="sp-stack" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span key={i} className="sp-sb sp-empty" />)}</div>;
  const shown = sorted.slice(0, 7), extra = sorted.length - shown.length;
  return (
    <div className="sp-stack" role="img" aria-label={sorted.map((s) => s.displayName).join(", ")}>
      {shown.map((s) => <span key={s.id} className={`sp-sb ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={38} height={38} /></span>)}
      {extra > 0 && <span className="sp-sb sp-more">+{extra}</span>}
    </div>
  );
}

function Scanning({ scan, onStop, onDone, onResume }: { scan: ScanState; onStop: () => void; onDone: () => void; onResume: () => void }) {
  const running = scan.phase === "running", done = scan.phase === "done";
  const n = scan.checked.toLocaleString("en-US");
  return (
    <div className="sp-hc-r sp-scanr">
      <img className="sp-scan-art" src={asset("tour-1")} alt="" width={96} height={171} />
      <div>
        <div className="sp-scan-top">
          <p className="sp-scan-n" aria-live="polite">
            {done ? <>Done. Checked {n} emails · found <span>{scan.found}</span></>
              : scan.phase === "failed" ? <>Stopped after {n} emails · found <span>{scan.found}</span></>
              : <>Checked {n} emails · found <span>{scan.found}</span> so far</>}
          </p>
        </div>
        <div className="sp-scan-m">
          <div className={`sp-meter${running ? " sp-wait" : ""}`} role="progressbar" aria-label="Email scan" aria-valuetext={running ? `${n} emails checked` : done ? "Finished" : "Stopped"} style={done ? { "--p": 100 } as CSSProperties : undefined}><i /></div>
          <p className={`sp-scan-s${scan.phase === "failed" ? " sp-err" : ""}`}>{running ? "Looking for receipts, renewals and trial notices." : scan.message}</p>
        </div>
        {scan.rows.length > 0 ? (
          <div className="sp-found">
            {scan.rows.map((s) => (
              <div key={s.id} className="sp-r" data-new>
                <span className={`sp-art ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={40} height={40} /></span>
                <div className="sp-m"><b>{s.displayName}</b><small>{s.kind === "trial" ? "Free trial" : s.amountCents == null ? "Amount unknown" : `${rs(s.amountCents)} / ${s.interval ?? "time"}`}{s.nextDueDate ? ` · renews ${short(s.nextDueDate)}` : ""}</small></div>
                <span className="sp-e"><b className="sp-new">New</b></span>
              </div>
            ))}
          </div>
        ) : running && <p className="sp-found-wait" id="sp-fw">Anything we find lands on the calendar below when the scan finishes.</p>}
        <div className="sp-eacts">
          {running && <button type="button" className="sp-btn" onClick={onStop}>Stop scan</button>}
          {done && <button type="button" className="sp-btn sp-primary" onClick={onDone}>{scan.rows.length ? "See my subscriptions" : "Back"}</button>}
          {scan.phase === "failed" && <><button type="button" className="sp-btn sp-primary" onClick={onResume}>Resume scan</button><button type="button" className="sp-btn" onClick={onDone}>Back</button></>}
        </div>
      </div>
    </div>
  );
}

export function Hero({ st, cal, today, sel, fresh, endedMonthly, card, scan, onPick, onScan, onAdd, onStopScan, onCloseScan }: {
  st: View; cal: Cal; today: string; sel: number | null; fresh: ReadonlySet<number>; endedMonthly: number;
  card: { label: string; others: number }; scan: ScanState | null;
  onPick: (id: number, kb: boolean, touch: boolean) => void; onScan: () => void; onAdd: () => void; onStopScan: () => void; onCloseScan: () => void;
}) {
  const m = monthlyTotal(cal.subs), late = cal.late.length;
  const unknown = cal.subs.filter((s) => s.amountCents == null || !s.interval).length;
  const empty = st === "disconnected" || st === "nothing";
  return (
    <section className="sp-card sp-hero" id="sp-hero" aria-label="Your card">
      <div className="sp-hero-top">
        <div className="sp-hc-l">
          <img className="sp-npcard" src={asset("np-card")} alt="" width={190} height={266} />
          <div>
            <p className="sp-cardlab">{card.label}
              <small>{NOTE[st] ?? "Charged to this card"}</small>
              {card.others > 0 && st !== "disconnected" && st !== "nothing" && <small className="sp-others">and {card.others} other {card.others === 1 ? "card" : "cards"}</small>}
            </p>
            <div id="sp-stkw"><Stack subs={cal.subs} /></div>
          </div>
        </div>
        {empty ? (
          <div className="sp-hc-r">
            <h2 className="sp-empty-h">{st === "nothing" ? "Gmail is connected. Nothing on your card yet." : "Your inbox already knows what you pay for"}</h2>
            <p className="sp-lede">{st === "nothing" ? "Scanning reads your email history for receipts, renewals and trial notices, and lists anything that repeats. It only fills this page, nothing else changes." : "Connect Gmail and we'll read your billing emails to build this list for you. Or skip it and add what you know by hand."}</p>
            <div className="sp-eacts">
              {st === "nothing" ? <button type="button" className="sp-btn sp-primary" onClick={onScan}>Scan email history</button> : <Link className="sp-btn sp-primary" to="/capture-health">Connect Gmail</Link>}
              <button type="button" className="sp-btn" onClick={onAdd}>Add one yourself</button>
            </div>
          </div>
        ) : st === "scanning" && scan ? (
          <Scanning scan={scan} onStop={onStopScan} onDone={onCloseScan} onResume={onScan} />
        ) : (
          <div className="sp-hc-r" data-swap>
            <p className="sp-kicker">{st === "allended" ? "What this card pays for now" : "What this card pays for, on average"}</p>
            <div className="sp-facts">
              <div className="sp-stat"><span className="sp-label">Every month</span><span className="sp-v sp-num"><small>Rs.</small>{num(m)}</span><span className="sp-s">{st === "allended" ? "nothing active" : unknown ? `monthly equivalent (${plural(unknown, "amount", "amounts")} unknown)` : "monthly equivalent"}</span></div>
              <div className="sp-stat"><span className="sp-label">Every year</span><span className="sp-v sp-num"><small>Rs.</small>{num(m * 12)}</span><span className="sp-s">{late ? (late === 1 ? "1 renewal is late" : `${late} renewals are late`) : st === "allended" ? "nothing active" : "all plans, per year"}</span></div>
            </div>
          </div>
        )}
      </div>
      <Calendar st={st} cal={cal} today={today} sel={sel} fresh={fresh} endedMonthly={endedMonthly} onPick={onPick} />
    </section>
  );
}
