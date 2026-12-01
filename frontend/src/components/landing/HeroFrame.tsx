import { useEffect, useRef, useState, type PointerEvent } from "react";
import { helloFor } from "../dashboard/greetingText";
import { landingArt } from "./art";
import { useLive } from "./hooks";
import {
  AUTO_PLAY, CHIPS, COPY, LIMIT, MONTH_LABEL, MONTH_ORDER, NOV_START, PAST, PAYMENTS, WIDEST_AMOUNT, planUsed, rs, toRow,
  type Month, type MonthKey, type Payment, type PayKey,
} from "./heroModel";
import { Ledger, type Row } from "./Ledger";
import { cx, LogoMark, vars } from "./primitives";
import { RollNumber, Swap } from "./SoftText";
import "./Hero.css";

/** The current month greets the visitor by their own clock, like the real dashboard. */
const helloNow = () => { const h = helloFor(new Date().getHours()); return h.question ? `${h.lead}?` : h.lead; };

type Nov = { food: number; trans: number; recv: number; rows: Row[] };

const SIDEBAR = ["Dashboard", "Transactions", "Budgets", "Bills", "Subscriptions"];
const withIds = (month: Month, nextId: () => number): Nov => ({ ...month, rows: month.rows.map(row => ({ ...row, id: nextId() })) });
const PAST_ROWS: Record<"sep" | "oct", Row[]> = {
  sep: PAST.sep.rows.map((row, id) => ({ ...row, id })),
  oct: PAST.oct.rows.map((row, id) => ({ ...row, id })),
};
const barState = (used: number) => (used >= 1 ? "over" : used >= .85 ? "warn" : undefined);
const mouseOnly = (fn: () => void) => (e: PointerEvent) => { if (e.pointerType === "mouse") fn(); };

type Toast = { up: boolean; who: string; amount: string; swap: number };

/**
 * The playable dashboard: sample data only, nothing leaves the page.
 * "Try a payment" sends a NayaPay notification, the row lands, the card bar moves and the sentence number rolls.
 * It plays by itself until the visitor's first touch, then never again.
 */
export function HeroFrame({ reduce, armed }: { reduce: boolean; armed: boolean }) {
  const [view, setView] = useState<MonthKey>("nov");
  const viewRef = useRef<MonthKey>("nov");
  const ids = useRef(100);
  const nextId = () => ++ids.current;
  const [nov, setNov] = useState<Nov>(() => withIds(NOV_START, nextId));
  const [layer, setLayer] = useState(0);
  const [freshId, setFreshId] = useState<number | null>(null);
  const [pulse, setPulse] = useState({ food: 0, trans: 0 });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>({ up: false, who: "", amount: "", swap: 0 });
  const [tries, setTries] = useState(0);
  const [say, setSay] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const firstChip = useRef<HTMLButtonElement>(null);
  const reduceRef = useRef(reduce);
  useEffect(() => { reduceRef.current = reduce; });

  /* the payment engine: one notification at a time, every timer cleared when the page goes */
  const alive = useRef(true);
  const timers = useRef(new Set<number>());
  const queue = useRef<{ payment: Payment; auto: boolean }[]>([]);
  const pumping = useRef<Promise<void> | null>(null);
  const toastUp = useRef(false);
  useEffect(() => {
    alive.current = true;
    const pending = timers.current, waiting = queue.current;
    return () => {
      alive.current = false;
      pending.forEach(id => window.clearTimeout(id)); pending.clear();
      waiting.length = 0; pumping.current = null; toastUp.current = false;
    };
  }, []);
  const wait = (ms: number) => new Promise<void>(resolve => {
    if (!alive.current) return;
    const id = window.setTimeout(() => { timers.current.delete(id); resolve(); }, ms);
    timers.current.add(id);
  });

  const show = (k: MonthKey) => {
    if (viewRef.current === k) return false;
    viewRef.current = k;
    setView(k); setLayer(l => l + 1); setFreshId(null);
    return true;
  };
  const resetNov = () => {
    setNov(withIds(NOV_START, nextId)); setFreshId(null);
    if (viewRef.current === "nov") setLayer(l => l + 1); else show("nov");
  };
  const apply = (p: Payment, quiet: boolean) => {
    const id = nextId();
    setNov(n => ({
      food: n.food + (p.bucket === "food" ? p.amount : 0),
      trans: n.trans + (p.bucket === "trans" ? p.amount : 0),
      recv: n.recv + (p.incoming ? p.amount : 0),
      rows: [{ ...toRow(p), id }, ...n.rows].slice(0, 8),
    }));
    if (viewRef.current === "nov") {
      setFreshId(id);
      const bucket = p.bucket;
      if (bucket && !reduceRef.current) setPulse(c => ({ ...c, [bucket]: c[bucket] + 1 }));
    }
    if (!quiet) setSay(`${p.incoming ? "Money received" : "Payment sent"} ${rs(p.amount)}, ${p.who}.`);
  };
  const toastIn = (p: Payment) => {
    const text = { who: `NayaPay · ${p.incoming ? "Money received" : "Payment sent"}`, amount: `${p.incoming ? "+" : ""}${rs(p.amount)} · ${p.who}` };
    if (toastUp.current) { setToast(t => ({ ...t, ...text, swap: t.swap + 1 })); return wait(160); }
    toastUp.current = true;
    setToast(t => ({ ...t, ...text, up: true }));
    return wait(250);
  };
  const toastOut = () => { toastUp.current = false; setToast(t => ({ ...t, up: false })); return wait(180); };
  const pump = async () => {
    while (queue.current.length) {
      const next = queue.current.shift()!;
      if (viewRef.current !== "nov") { show("nov"); await wait(240); }
      await toastIn(next.payment);
      await wait(380);
      apply(next.payment, next.auto);
      await wait(queue.current.length ? 140 : 560);
      if (!queue.current.length) await toastOut();
    }
  };
  const send = (payment: Payment, auto: boolean): Promise<void> => {
    if (reduceRef.current) { show("nov"); apply(payment, auto); return Promise.resolve(); }
    if (queue.current.length >= 4) { show("nov"); apply(payment, true); return pumping.current ?? Promise.resolve(); } // a flood of taps still counts, without more notifications
    queue.current.push({ payment, auto });
    if (!pumping.current) pumping.current = pump().then(() => { pumping.current = null; }, () => { pumping.current = null; });
    return pumping.current;
  };

  const stop = useLive(frame, n => {
    const i = n % AUTO_PLAY.length;
    if (i === 0 && n > 0) resetNov();
    return send(PAYMENTS[AUTO_PLAY[i]], true);
  }, 4200, { enabled: !reduce, first: 1500 });

  const onChip = (key: PayKey) => { stop(); setTries(t => t + 1); void send(PAYMENTS[key], false); };
  const onReset = () => {
    stop(); setTries(0); queue.current.length = 0; resetNov(); setSay("Sample data reset.");
    firstChip.current?.focus({ preventScroll: true }); // Reset hides itself, so focus moves on
  };

  const data: { food: number; trans: number; recv: number; rows: Row[] } = view === "nov" ? nov : { ...PAST[view], rows: PAST_ROWS[view] };
  const copy = COPY[view];
  const leftFood = LIMIT.food - data.food, leftTrans = LIMIT.trans - data.trans;
  const foodUsed = Math.min(1, data.food / LIMIT.food), transUsed = Math.min(1, data.trans / LIMIT.trans);

  const hover = (key: string) => ({ onPointerEnter: mouseOnly(() => setHighlight(key)), onPointerLeave: mouseOnly(() => setHighlight(null)) });
  const mark = (key: string) => ({
    ...hover(key), tabIndex: 0,
    onFocus: () => setHighlight(key), onBlur: () => setHighlight(null),
  });
  const entrance = (delay: number) => ({ className: cx("pre", armed && "in"), style: vars({ "--delay": `${delay}ms`, "--dur": "700ms", "--rise": "18px" }) });
  const frameIn = entrance(140), tryIn = entrance(200);

  return <div className="hx-demo" onPointerDownCapture={stop}>
    <div ref={frame} className={cx("hx-frame", frameIn.className)} style={frameIn.style} role="group" aria-label="Sample NayaSpend dashboard. Try the month buttons and the payment buttons below it.">
      <div className="hx-win">
        <div className="hx-wbar" aria-hidden="true"><i /><i /><i /><span className="hx-url"><svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="9.5" rx="2.6" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>nayaspend.app</span></div>
        <div className="hx-app">
          <aside className="hx-side" aria-hidden="true">
            <b className="hx-sb"><span className="hx-logo"><LogoMark size={22} /></span>NayaSpend</b>
            {SIDEBAR.map((item, i) => <span key={item} className={i === 0 ? "on" : undefined}>{item}</span>)}
          </aside>
          <div className="hx-pg">
            <div>
              <p className="hx-gcap"><Swap value={copy.caption ?? helloNow()} reduce={reduce} /></p>
              <div className="hx-stack">
                <p className="hx-gs">
                  <Swap value={copy.lead} reduce={reduce} />
                  <mark className={cx("hx-lk", highlight === "food" && "hl")} data-link="food" {...mark("food")}>
                    <RollNumber value={rs(Math.abs(leftFood))} reduce={reduce} />
                    <Swap value={leftFood >= 0 ? " left for food" : " over on food"} reduce={reduce} />
                  </mark>, and <mark className={cx("hx-lk", highlight === "bill" && "hl")} data-link="bill" {...mark("bill")}>
                    <Swap value={copy.bill} reduce={reduce} />
                  </mark>.
                </p>
                {MONTH_ORDER.map(k => <p key={k} className="hx-gx" aria-hidden="true">{`${COPY[k].lead}${WIDEST_AMOUNT} left for food, and ${COPY[k].bill}.`}</p>)}
              </div>
            </div>
            <div className="hx-ruler" role="group" aria-label="Month">
              {MONTH_ORDER.map(k => <button key={k} type="button" className="hx-rm" aria-pressed={view === k} aria-label={MONTH_LABEL[k]} onClick={() => { stop(); show(k); }}>
                <span className="hx-rl">{COPY[k].name}<small>{k === "nov" ? "so far" : ""}</small></span>
                <i aria-hidden="true"><s style={vars({ "--p": planUsed(k === "nov" ? nov : PAST[k]) })} /></i>
              </button>)}
            </div>
            <div className="hx-cols">
              <div className="hx-shelf">
                <div className={cx("hx-pc hx-card", highlight === "food" && "hl")} data-k="food" {...hover("food")}>
                  <img className="hx-gl" src={landingArt("ic-cafe")} alt="" width={38} height={38} />
                  <div className="hx-pm"><b>Food and drink</b>
                    <small><RollNumber value={rs(Math.abs(leftFood))} reduce={reduce} /><Swap value={leftFood >= 0 ? ` left of ${rs(LIMIT.food)}` : ` over ${rs(LIMIT.food)}`} reduce={reduce} /></small>
                    <div className={cx("hx-bar", barState(foodUsed))}><i style={vars({ "--p": foodUsed })} /></div>
                  </div>
                  {pulse.food > 0 && <span key={pulse.food} className="hx-pulse" aria-hidden="true" />}
                </div>
                <div className={cx("hx-pc hx-card", highlight === "trans" && "hl")} data-k="trans" {...hover("trans")}>
                  <img className="hx-gl" src={landingArt("ic-ride")} alt="" width={38} height={38} />
                  <div className="hx-pm"><b>Transport</b>
                    <small><RollNumber value={rs(Math.abs(leftTrans))} reduce={reduce} /><Swap value={leftTrans >= 0 ? ` left of ${rs(LIMIT.trans)}` : ` over ${rs(LIMIT.trans)}`} reduce={reduce} /></small>
                    <div className={cx("hx-bar", barState(transUsed))}><i style={vars({ "--p": transUsed })} /></div>
                  </div>
                  {pulse.trans > 0 && <span key={pulse.trans} className="hx-pulse" aria-hidden="true" />}
                </div>
                <div className={cx("hx-pc hx-card bill", highlight === "bill" && "hl")} data-k="bill" {...hover("bill")}>
                  <img className="hx-gl" src={landingArt("ic-wifi")} alt="" width={38} height={38} />
                  <div className="hx-pm"><b>Broadband</b><small><Swap value={copy.billNote} reduce={reduce} /></small></div>
                  <Swap as="span" className="hx-date" value={`${copy.dateMonth}|${copy.dateDay}`} reduce={reduce} render={v => { const [month, day] = v.split("|"); return <><small>{month}</small>{day}</>; }} />
                </div>
              </div>
              <div className="hx-today hx-card">
                <div className="hx-th"><b>Latest payments</b><small>Received <RollNumber className="in" value={rs(data.recv)} reduce={reduce} /></small></div>
                <Ledger layer={layer} rows={data.rows} freshId={freshId} reduce={reduce} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="hx-toast" data-up={toast.up} aria-hidden="true">
        <img className="hx-npi" src={landingArt("np-icon")} alt="" width={28} height={28} />
        <div key={toast.swap} className="hx-tb" data-swap={toast.swap > 0}><b>{toast.who}</b><small>{toast.amount}</small></div>
      </div>
      <p className="sr" aria-live="polite">{say}</p>
    </div>

    <div className={cx("hx-try", tryIn.className)} style={tryIn.style}>
      <div className="hx-th2"><p>Try a payment</p><button type="button" className={cx("hx-rst", tries >= 3 && "on")} onClick={onReset}>Reset</button></div>
      <div className="hx-chips">
        {CHIPS.map((chip, i) => <button key={chip.key} ref={i === 0 ? firstChip : undefined} type="button" className={cx("hx-chip", PAYMENTS[chip.key].incoming && "in")} onClick={() => onChip(chip.key)}>
          <img src={landingArt(`ic-${PAYMENTS[chip.key].icon}`)} alt="" width={28} height={28} /><span>{chip.label}</span><b>{chip.amount}</b>
        </button>)}
      </div>
      <p className="hx-fine">Sample data. Nothing leaves this page.</p>
    </div>
  </div>;
}
