import { useRef } from "react";
import { landingArt } from "./art";
import { FOOD_PLAN, formatRs } from "./content";
import { useArmed } from "./hooks";
import { Check, cx, Glyph, LogoMark, NayaPayIcon, Ring, vars } from "./primitives";
import { useFeed, type FeedRow } from "./useFeed";

const NAV_ICONS = [
  "M4 11l8-6.5 8 6.5M6 10v9h12v-9",
  "M5 7h14M5 12h14M5 17h9",
  "M12 4v8h8M12 4a8 8 0 1 0 8 8",
  "M4 10h16M9 3.5v4M15 3.5v4M7 5.5h10a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3z",
  "M12 9v4.2l2.6 1.6M9 3h6M12 5.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z",
];

function Dashboard({ rows, planText }: { rows: FeedRow[]; planText: React.RefObject<HTMLElement> }) {
  return <div className="win">
    <div className="wbar"><i /><i /><i /><span className="url"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.6" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>nayaspend.app</span></div>
    <div className="wbody">
      <aside className="side" aria-hidden="true"><span className="lg"><LogoMark size={22} /></span>{NAV_ICONS.map((d, i) => <span key={i} className={i === 0 ? "on" : undefined}><svg viewBox="0 0 24 24"><path d={d} /></svg></span>)}</aside>
      <div className="main">
        <div className="mh"><div><small>November</small><b>Your month</b></div><div className="mtabs" aria-hidden="true"><span className="on">Overview</span><span>Plan</span><span>Bills</span></div></div>
        <div className="mgrid">
          <div className="wc plan"><Ring /><div><b ref={planText}>{formatRs(FOOD_PLAN.left)} left</b><span>of the {formatRs(FOOD_PLAN.limit)} food plan</span></div></div>
          <div className="wc bill"><Glyph name="wifi" /><div><b>Broadband bill</b><span>Due in 3 days</span></div><span className="date sm"><small>NOV</small>21</span></div>
        </div>
        <div className="wc list">
          <div className="lh"><b>Recent purchases</b><span>From NayaPay emails</span></div>
          <div className="dlist">
            {rows.map(({ key, purchase, slot, visible, fresh }) => <div key={key} className={cx("dr", fresh && "fresh")} style={vars({ "--i": slot, opacity: visible ? 1 : 0 })}>
              <Glyph name={purchase.icon} /><div><b>{purchase.name}</b><span>{purchase.category}</span></div><em>{formatRs(purchase.amount)}</em>
            </div>)}
          </div>
        </div>
      </div>
    </div>
  </div>;
}

function StatusBar() {
  return <div className="sb"><b>9:41</b><span className="sbi" aria-hidden="true">
    <svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5.5" width="3" height="6.5" rx="1" /><rect x="10" y="3" width="3" height="9" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
    <svg viewBox="0 0 17 12"><path d="M1 4.2a11 11 0 0 1 15 0M3.5 6.9a7.4 7.4 0 0 1 10 0M6 9.5a3.8 3.8 0 0 1 5 0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /><circle cx="8.5" cy="11" r="1.1" /></svg>
    <svg viewBox="0 0 27 12"><rect x=".6" y=".6" width="22" height="10.8" rx="3.2" fill="none" stroke="currentColor" strokeWidth="1" opacity=".45" /><rect x="2" y="2" width="17" height="8" rx="2" /><rect x="24" y="4" width="2" height="4" rx="1" opacity=".5" /></svg>
  </span></div>;
}

function NayaPayPhone({ purchase, check }: { purchase: { name: string; amount: number; merchant: string }; check: React.RefObject<HTMLDivElement> }) {
  return <div className="phone np" aria-hidden="true">
    <i className="nch" />
    <div className="scr">
      <StatusBar />
      <div className="npb"><NayaPayIcon /><b>NayaPay</b></div>
      <div className="pmid">
        <div className="okc" ref={check}><svg viewBox="0 0 24 24"><path d="M5.5 12.5l4.2 4.2 8.8-9.2" /></svg></div>
        <h4>Payment sent</h4>
        <div key={`amount-${purchase.name}`} className="amt pamt swapin">{formatRs(purchase.amount)}</div>
        <p key={`who-${purchase.name}`} className="pwho swapin">{purchase.merchant}</p>
      </div>
      <div className="pbot">
        <div className="crd"><img src={landingArt("np-card")} alt="" width={333} height={466} /><div><b>Debit card</b><span>&bull;&bull;&bull;&bull; 4821</span></div></div>
        <div className="done">Done</div>
      </div>
    </div>
  </div>;
}

export function Hero({ reduce }: { reduce: boolean }) {
  const armed = useArmed();
  const scene = useRef<HTMLDivElement>(null);
  const { rows, shown, check, planText } = useFeed(reduce, scene);
  const enter = (delay: number, dur?: number, rise?: number) => ({
    className: armed ? "in" : "",
    style: vars({ "--delay": `${delay}ms`, ...(dur ? { "--dur": `${dur}ms` } : {}), ...(rise ? { "--rise": `${rise}px` } : {}) }),
  });
  const pre = (delay: number, dur: number, rise: number, extra = "") => { const e = enter(delay, dur, rise); return { className: cx("pre", extra, e.className), style: e.style }; };
  return <section className="hero" id="hero" aria-labelledby="hero-title">
    <div className="wrap g">
      <div>
        <h1 id="hero-title" {...pre(0, 700, 20)}>Spending happens. <br /><em>Clarity follows.</em></h1>
        <p {...pre(80, 600, 12, "lead")}>NayaPay lives on your phone. NayaSpend turns its emails into a web dashboard: spending, budgets, bills, and the subscriptions and free trials you would forget.</p>
        <div {...pre(150, 600, 10, "actions")}><a className="btn p" href="#problem">See how</a><a className="btn" href="/login">Sign in with Google</a></div>
        <ul {...pre(200, 500, 8, "intro")}>
          <li><b>Reads</b> the NayaPay emails you already get.</li>
          <li><b>Sorts</b> every purchase, and remembers your fixes.</li>
          <li><b>Watches</b> bills, subscriptions and free trials.</li>
        </ul>
      </div>
      <div ref={scene} {...pre(110, 800, 24, "scene hdA")}>
        <div className="disc" aria-hidden="true" />
        <div className={cx("wdeco deco", armed && "in")} style={vars({ "--delay": "300ms" })}><Dashboard rows={rows} planText={planText} /></div>
        <div className={cx("pdeco deco", armed && "in")} style={vars({ "--delay": "520ms" })}><NayaPayPhone purchase={shown} check={check} /></div>
      </div>
    </div>
  </section>;
}
