import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { GmailLogo } from "../GmailLogo";
import { landingArt } from "./art";
import { BrandMark, type Brand } from "./BrandMark";
import { rs } from "./heroModel";
import { clamp, useIdleReset, useSeen } from "./hooks";
import { cx, LogoMark, vars } from "./primitives";
import { Reveal } from "./Reveal";
import "./Features.css";

const EASE = "cubic-bezier(.23,1,.32,1)";
const HOP: Keyframe[] = [{ transform: "translateY(0) scale(1,1)" }, { transform: "translateY(0) scale(1.06,.9)", offset: .18 }, { transform: "translateY(-14px) scale(.96,1.06)", offset: .5 }, { transform: "translateY(0) scale(1.04,.95)", offset: .8 }, { transform: "translateY(0) scale(1,1)" }];
const NOD: Keyframe[] = [{ transform: "rotate(0)" }, { transform: "rotate(-7deg)", offset: .3 }, { transform: "rotate(5deg)", offset: .65 }, { transform: "rotate(0)" }];
const STAMP: Keyframe[] = [{ transform: "scale(1)" }, { transform: "scale(1.12) rotate(-4deg)", offset: .4 }, { transform: "scale(1)" }];

/** The art's inner node takes one-shot hops (WAAPI) so they never fight the CSS transform the tile state puts on the outer node. */
function useArtCue(reduce: boolean) {
  const inner = useRef<HTMLSpanElement>(null);
  const play = useCallback((frames: Keyframe[]) => {
    const el = inner.current;
    if (reduce || !el || typeof el.animate !== "function") return;
    el.animate(frames, { duration: 460, easing: EASE });
  }, [reduce]);
  return [inner, play] as const;
}

/** Runs `fn` when `value` changes, never on the first render. */
function useOnChange<T>(value: T, fn: (value: T) => void) {
  const prev = useRef(value), latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    latest.current(value);
  }, [value]);
}

const Tick = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const Bang = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v7M12 18h.01" /></svg>;

/** One feature: the sentence first, then a light demo panel (all sample data) with an illustration standing behind its top edge. */
function Tile({ tile, seen, area, delay, state, panelClass, art, badge, inner, title, text, children }: {
  tile: RefObject<HTMLElement>; seen: boolean; area: string; delay: number; state: string; panelClass: string;
  art: { name: string; w: number; h: number }; badge?: { bad?: boolean; ok: boolean }; inner: RefObject<HTMLSpanElement>;
  title: string; text: string; children: ReactNode;
}) {
  return <article ref={tile} className={cx("kf-tile", area, "rv", seen && "in")} data-s={state} style={vars({ "--delay": `${delay}ms` })}>
    <div className="kf-tx"><h3>{title}</h3><p>{text}</p></div>
    <div className={cx("kf-panel", panelClass)}>
      <span className="kf-art" aria-hidden="true"><span className="kf-in" ref={inner}>
        <img src={landingArt(art.name)} alt="" width={art.w} height={art.h} />
        {badge?.bad !== undefined && <i className={cx("kf-bg", "bad", badge.bad && "on")}><Bang /></i>}
        <i className={cx("kf-bg", "ok", badge?.ok && "on")}><Tick /></i>
      </span></span>
      {children}
    </div>
  </article>;
}

const Mark = ({ size = 22 }: { size?: number }) => <span className="kf-mk"><LogoMark size={size} /></span>;

/* 1 · overspend: drag the Food plan past 80% and 100% (custom slider: 1:1 pointer drag, rubber band, spring settle, keys) */
/* The thumb centre travels PAD..width-PAD (thumb radius 14 + 8 of rubber room), so it never leaves the slider box. */
const PAD = 22;
const FOOD_START = 55, FOOD_LIMIT = 20000, PER_STEP = 200, MAX = 120;
const rubber = (over: number, d: number) => (over < 0 ? -1 : 1) * (1 - 1 / (Math.abs(over) * .55 / d + 1)) * d;
function HeadsUp({ reduce }: { reduce: boolean }) {
  const [tile, seen] = useSeen<HTMLElement>();
  const [inner, play] = useArtCue(reduce);
  const sl = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(FOOD_START);
  const [hint, setHint] = useState(true);
  const m = useRef({ pos: FOOD_START, vel: 0, tw: 300, raf: 0, drag: false, grab: 0, left: 0, shown: FOOD_START, samples: [] as { t: number; p: number }[] });

  const paint = useCallback(() => {
    const s = m.current, f = clamp(s.pos, 0, MAX) / MAX;
    sl.current?.style.setProperty("--f", f.toFixed(4));
    sl.current?.style.setProperty("--fs", ((PAD + f * Math.max(0, s.tw - 2 * PAD)) / s.tw).toFixed(4));
    tile.current?.style.setProperty("--sp", f.toFixed(4));
    const v = Math.round(clamp(s.pos, 0, MAX));
    if (v !== s.shown) { s.shown = v; setValue(v); }
  }, [tile]);
  const spring = useCallback((to: number, k = 240, c = 2 * Math.sqrt(k)) => {
    const s = m.current;
    cancelAnimationFrame(s.raf);
    if (reduce) { s.pos = to; s.vel = 0; paint(); return; }
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(.032, (now - last) / 1000); last = now;
      s.vel += (-k * (s.pos - to) - c * s.vel) * dt; s.pos += s.vel * dt; paint();
      if (Math.abs(s.pos - to) < .03 && Math.abs(s.vel) < .2) { s.pos = to; s.vel = 0; paint(); return; }
      s.raf = requestAnimationFrame(frame);
    };
    s.raf = requestAnimationFrame(frame);
  }, [reduce, paint]);
  const arm = useIdleReset(tile, () => spring(FOOD_START));
  const touched = () => { setHint(false); arm(); };

  useEffect(() => {
    const el = sl.current;
    if (!el) return;
    const measure = () => { m.current.tw = el.clientWidth || 300; el.style.setProperty("--span", `${Math.max(1, m.current.tw - 2 * PAD)}px`); paint(); };
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paint]);
  useEffect(() => () => cancelAnimationFrame(m.current.raf), []);

  const level = value >= 100 ? "over" : value >= 80 ? "warn" : "ok";
  useOnChange(level, now => {
    play(now === "over" ? HOP : now === "warn" ? NOD : STAMP);
    const mark = tile.current?.querySelector<HTMLElement>(now === "over" ? ".kf-t100" : ".kf-t80");
    if (!reduce && mark && typeof mark.animate === "function") mark.animate([{ transform: "scaleY(1)" }, { transform: "scaleY(1.6)", offset: .35 }, { transform: "scaleY(1)" }], { duration: 320, easing: EASE });
  });

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    const el = e.currentTarget, s = m.current;
    el.setPointerCapture?.(e.pointerId);
    s.drag = true; el.classList.add("drag"); el.classList.remove("settle"); cancelAnimationFrame(s.raf); s.vel = 0;
    s.left = el.getBoundingClientRect().left;
    const span = Math.max(1, s.tw - 2 * PAD), x = e.clientX - s.left, tx = PAD + clamp(s.pos, 0, MAX) / MAX * span, near = Math.abs(x - tx) <= 24;
    s.grab = near ? x - tx : 0;
    s.samples = [{ t: e.timeStamp, p: s.pos }];
    if (!near) spring(clamp((x - PAD) / span * MAX, 0, MAX), 700, 52);
    touched();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = m.current;
    if (!s.drag) return;
    const span = Math.max(1, s.tw - 2 * PAD), raw = (e.clientX - s.left - s.grab - PAD) / span * MAX, c = clamp(raw, 0, MAX);
    cancelAnimationFrame(s.raf);
    s.pos = c;
    e.currentTarget.style.setProperty("--rb", `${rubber((raw - c) / MAX * span, PAD - 17).toFixed(1)}px`);
    paint(); arm();
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const s = m.current, el = e.currentTarget;
    if (!s.drag) return;
    s.drag = false; s.vel = 0;
    el.classList.remove("drag"); el.classList.add("settle"); el.style.setProperty("--rb", "0px");
    paint(); arm();
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 10, PageDown: -10 } as Record<string, number>)[e.key];
    let to: number;
    if (step !== undefined) to = Math.round(clamp(m.current.pos, 0, MAX)) + step;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = MAX;
    else return;
    e.preventDefault();
    spring(clamp(to, 0, MAX), 260, 32); touched();
  };

  const spent = value * PER_STEP;
  const sent = value >= 100 ? "100" : value >= 80 ? "80" : "0";
  const label = value > 100 ? `${rs(spent - FOOD_LIMIT)} over ${rs(FOOD_LIMIT)}` : `${rs(spent)} of ${rs(FOOD_LIMIT)}`;
  const valueText = `${rs(spent)} spent, ${value} percent of the Food plan${value >= 100 ? ", over plan, alert email sent" : value >= 80 ? ", 80 percent alert email sent" : ""}`;
  return <Tile tile={tile} seen={seen} area="kf-t1" delay={40} state={level} panelClass="kf-spend" inner={inner} art={{ name: "mascot-coin", w: 198, h: 200 }} badge={{ ok: false }}
    title="Know before you overspend." text="Alerts at 80% and 100% of a plan.">
    <div>
      <div className="kf-plan">
        <img src={landingArt("ic-cafe")} alt="" width={32} height={32} />
        <div><b>Food and drink</b><small>{label}</small></div>
        <span className={cx("kf-hint", !hint && "off")} aria-hidden="true">Drag</span>
      </div>
      <div ref={sl} className="kf-sl" role="slider" tabIndex={0} aria-label="Spent so far on the Food plan" aria-valuemin={0} aria-valuemax={MAX} aria-valuenow={value} aria-valuetext={valueText} data-s={level}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
        <span className="kf-trk"><i className="kf-fill" /></span><i className="kf-tk kf-t80" aria-hidden="true" /><i className="kf-tk kf-t100" aria-hidden="true" /><span className="kf-th" aria-hidden="true" />
      </div>
      <div className="kf-ticks" aria-hidden="true"><span style={{ left: "calc(22px + (100% - 44px) * .66667)" }}>80%</span><span style={{ left: "calc(22px + (100% - 44px) * .83333)" }}>100%</span></div>
    </div>
    <div className="kf-mails" data-s={sent} aria-live="polite">
      <div className="kf-mail m0" aria-hidden={sent !== "0"}><span>No alert yet</span></div>
      <div className="kf-mail m80" aria-hidden={sent !== "80"}><Mark /><div><b>Food is at 80%</b><small>Rs&nbsp;4,000 left this month.</small></div></div>
      <div className="kf-mail m100" aria-hidden={sent !== "100"}><Mark /><div><b>Food is over plan</b><small>You passed Rs&nbsp;20,000.</small></div></div>
    </div>
  </Tile>;
}

/* 2 · capture: switch Gmail off and see the email; the inbox art greys and tilts */
type Capture = "on" | "off" | "back";
function CaptureStops({ reduce }: { reduce: boolean }) {
  const [tile, seen] = useSeen<HTMLElement>();
  const [inner, play] = useArtCue(reduce);
  const [state, setState] = useState<Capture>("on");
  const connected = state !== "off";
  const arm = useIdleReset(tile, () => setState("on"));
  const toggle = () => {
    const next: Capture = connected ? "off" : "back";
    setState(next); play(next === "off" ? NOD : HOP); arm();
  };
  return <Tile tile={tile} seen={seen} area="kf-t2" delay={100} state={state} panelClass="kf-cap" inner={inner} art={{ name: "ic-inbox", w: 176, h: 176 }} badge={{ bad: state === "off", ok: state === "back" }}
    title="Told if capture stops." text="We email you, then again when it is fixed.">
    <div className="kf-prow">
      <span className="kf-pipe" data-on={connected ? "1" : "0"}>
        <span className="kf-pk"><GmailLogo className="kf-gmail" /></span>
        <span className="kf-line"><i /><i /><i /><b className="kf-cut" aria-hidden="true">&times;</b></span>
        <span className="kf-pk"><LogoMark size={26} /></span>
      </span>
      <button type="button" className="kf-sw" role="switch" aria-label="Gmail connection" aria-checked={connected} onClick={toggle}>
        <span>{connected ? "On" : "Off"}</span><span className="kf-knob" aria-hidden="true"><i /></span>
      </button>
    </div>
    <div className="kf-inbox" data-s={state} aria-live="polite" aria-atomic="true">
      <div className="kf-em on" aria-hidden={state !== "on"}><Mark /><div><small>NayaSpend</small><b>All quiet</b><span>Emails are arriving.</span></div></div>
      <div className="kf-em off" aria-hidden={state !== "off"}><Mark /><div><small>NayaSpend &middot; now</small><b>Capture stopped</b><span>Reconnect Gmail to resume.</span></div></div>
      <div className="kf-em back" aria-hidden={state !== "back"}><Mark /><div><small>NayaSpend &middot; now</small><b>Back on track</b><span>Capture is working again.</span></div></div>
    </div>
  </Tile>;
}

/* 3 · review: set the details of one email once; the receipt rises and ticks */
const CATEGORIES = ["Food", "Transport", "Bills"];
function ReviewCard({ reduce }: { reduce: boolean }) {
  const [tile, seen] = useSeen<HTMLElement>();
  const [inner, play] = useArtCue(reduce);
  const [incoming, setIncoming] = useState(false);
  const [category, setCategory] = useState("");
  const [saved, setSaved] = useState(false);
  const arm = useIdleReset(tile, () => { setIncoming(false); setCategory(""); setSaved(false); });
  const touched = () => { setSaved(false); play(NOD); arm(); };
  return <Tile tile={tile} seen={seen} area="kf-t3" delay={160} state={saved ? "done" : category ? "pick" : "idle"} panelClass="kf-review" inner={inner} art={{ name: "mascot-receipt", w: 173, h: 200 }} badge={{ ok: saved }}
    title="Nothing slips through." text="Unclear emails wait for you to confirm.">
    <form className="kf-rv" onSubmit={e => e.preventDefault()}>
      <div className="kf-opts kf-seg" role="radiogroup" aria-label="Money in or out">
        <label><input className="sr" type="radio" name="kf-dir" value="out" checked={!incoming} onChange={() => { setIncoming(false); touched(); }} /><span>Out</span></label>
        <label><input className="sr" type="radio" name="kf-dir" value="in" checked={incoming} onChange={() => { setIncoming(true); touched(); }} /><span>In</span></label>
      </div>
      <div className="kf-opts" role="radiogroup" aria-label="Category">
        {CATEGORIES.map(c => <label key={c}><input className="sr" type="radio" name="kf-cat" value={c} checked={category === c} onChange={() => { setCategory(c); touched(); }} /><span>{c}</span></label>)}
      </div>
      <div className="kf-pv">
        <div><span className={cx("kf-amt", incoming && "in")}>{incoming ? "+" : "−"}{rs(1200)}</span><small aria-live="polite">{saved ? `Saved to ${category}` : category || "Pick a category"}</small></div>
        <button type="button" className={cx("kf-save", saved && "done")} disabled={!category} onClick={() => { if (!category) return; setSaved(true); play(HOP); arm(); }}>{saved ? "✓ Saved" : "Save"}</button>
      </div>
    </form>
  </Tile>;
}

/* 4 · renewals: real logos, and a free trial the visitor can mark as cancelled (nothing is cancelled for them) */
const RENEWALS: { brand: Brand; name: string; when: string; amount: string }[] = [
  { brand: "netflix", name: "Netflix", when: "in 3 days", amount: "Rs 1,100" },
  { brand: "spotify", name: "Spotify", when: "in 9 days", amount: "Rs 299" },
  { brand: "icloud", name: "iCloud+", when: "in 12 days", amount: "Rs 450" },
];
function Renewals({ reduce }: { reduce: boolean }) {
  const [tile, seen] = useSeen<HTMLElement>();
  const [inner, play] = useArtCue(reduce);
  const [cancelled, setCancelled] = useState(false);
  const trial = useRef<HTMLDivElement>(null);
  const arm = useIdleReset(tile, () => setCancelled(false));
  const toggle = () => {
    const next = !cancelled;
    setCancelled(next); play(next ? HOP : STAMP); arm();
    if (next && !reduce && typeof trial.current?.animate === "function") {
      trial.current.animate([{ scale: "0.97" }, { scale: "1.02", offset: .55 }, { scale: "1" }], { duration: 460, easing: EASE });
    }
  };
  return <Tile tile={tile} seen={seen} area="kf-t4" delay={140} state={cancelled ? "1" : "0"} panelClass="kf-ren" inner={inner} art={{ name: "ic-stream", w: 176, h: 176 }} badge={{ ok: cancelled }}
    title="No surprise renewals." text="Reminders before subscriptions and trials bill.">
    <div className="kf-subs">
      <b className="kf-sh">Coming up</b>
      <ul className="kf-rn">{RENEWALS.map(r => <li key={r.brand}><BrandMark brand={r.brand} /><b>{r.name}</b><small>{r.when}</small><span className="kf-amt">{r.amount}</span></li>)}</ul>
    </div>
    <div ref={trial} className="kf-trial" data-c={cancelled ? "1" : "0"}>
      <span className="kf-pill">Free trial</span>
      <b className="kf-tn">Streaming trial</b>
      <div className="kf-ts" aria-live="polite">
        <span className="kf-p" aria-hidden={cancelled}><i className="kf-d" aria-hidden="true" />Bills in 2 days &middot; Rs&nbsp;1,100</span>
        <span className="kf-q" aria-hidden={!cancelled}><i className="kf-ck" aria-hidden="true" />Rs&nbsp;1,100 not charged</span>
      </div>
      <button type="button" className="kf-cx" aria-pressed={cancelled} onClick={toggle}>{cancelled ? "Undo" : "I cancelled it"}</button>
    </div>
  </Tile>;
}

export function Features({ reduce }: { reduce: boolean }) {
  return <section className="kf-k5" id="toolkit" aria-labelledby="toolkit-title"><div className="wrap">
    <Reveal as="h2" id="toolkit-title">The small things that keep you <em>on track.</em></Reveal>
    <div className="kf-kg">
      <HeadsUp reduce={reduce} />
      <CaptureStops reduce={reduce} />
      <ReviewCard reduce={reduce} />
      <Renewals reduce={reduce} />
    </div>
  </div></section>;
}
