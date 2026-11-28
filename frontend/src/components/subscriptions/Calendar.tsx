import { Fragment, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { asset, iconName, kOf } from "./art";
import { Ring } from "./Ring";
import {
  addDays, day, dayOrder, fmtA, MONS, plural, rs, sumDay, sumDefault, sumFor, sumKey, wdm, type Cal, type Part, type Row, type Sum, type View,
} from "./model";

// The hero's "Next 30 days": one column per day, each service's icon on its renewal date with its amount,
// today marked, the late ones pinned at the start, weekly plans repeating as dots, trial ends as the days-left ring.
// A crowded day never grows the strip: one tile plus a "+N" button in the second slot. Hovering or focusing a
// tile (or "+N") rewrites the summary line underneath, which replaces tooltips.

type Hover = { id: number; rep: number | null } | { day: string } | null;
const SEP = <>{" "}<i className="sp-dot">·</i>{" "}</>;

function Runs({ part }: { part: Part }) {
  return <>{part.map((r, i) => (typeof r === "string" ? <Fragment key={i}>{r}</Fragment> : "b" in r ? <b key={i}>{r.b}</b> : "lt" in r ? <span key={i} className="sp-lt">{r.lt}</span> : <span key={i} className="sp-wn">{r.wn}</span>))}</>;
}
export function SummaryLine({ sum, animate, id = "sp-hst" }: { sum: Sum; animate: boolean; id?: string }) {
  return (
    <div className="sp-hsum" id="sp-hsum">
      <span id="sp-hsi"><span className={`sp-hs-i${sum.plain ? " sp-plain" : ""} ${sum.k ?? ""}`}><img src={asset(sum.img)} alt="" width={28} height={28} /></span></span>
      <p className={`sp-hs-t${animate ? " sp-sw" : ""}`} id={id} key={sumKey(sum)}>
        {sum.parts.map((p, i) => <Fragment key={i}>{i > 0 && SEP}<Runs part={p} /></Fragment>)}
      </p>
    </div>
  );
}

const ariaFor = (s: Row) => {
  if (s.kind === "trial") return `${s.displayName}, free trial ends ${s.trialEndsOn ? wdm(s.trialEndsOn) : "on an unknown date"}, ${s.amountCents == null ? "price after unknown" : `then ${rs(s.amountCents)}`}`;
  const when = !s.nextDueDate ? "no date" : s.overdue ? `was due ${wdm(s.nextDueDate)}, ${plural(-(s.daysUntilDue as number), "day", "days")} late` : `renews ${wdm(s.nextDueDate)}`;
  return `${s.displayName}, ${s.amountCents == null ? "amount unknown" : rs(s.amountCents)}, ${when}`;
};

type TileProps = { s: Row; sel: number | null; fresh: ReadonlySet<number>; onPick: (id: number, kb: boolean, touch: boolean) => void };
function Tile({ s, sel, fresh, onPick }: TileProps) {
  const trial = s.kind === "trial", nil = s.amountCents == null;
  return (
    <button
      type="button"
      className={`sp-tb${trial ? " sp-tri" : ""}${s.overdue ? " sp-lt" : ""}${fresh.has(s.id) ? " sp-land" : ""}`}
      data-hp={s.id}
      aria-pressed={s.id === sel}
      aria-label={ariaFor(s)}
      onClick={(e) => onPick(s.id, e.detail === 0, (e.nativeEvent as PointerEvent).pointerType === "touch")}
    >
      {trial ? <Ring s={s} /> : <span className={`sp-ti ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={32} height={32} /></span>}
      <span className={`sp-ta${nil ? " sp-nil" : ""}`}>{nil ? "?" : fmtA(s.amountCents as number)}</span>
    </button>
  );
}

function DayStack({ list, d, today, tile, onMore }: { list: Row[]; d: number | "late"; today: string; tile: (s: Row) => JSX.Element; onMore: (id: number, key: string) => void }) {
  const order = dayOrder(list);
  if (order.length <= 2) return <>{order.map(tile)}</>;
  const rest = order.slice(1), when = d === "late" ? "late" : wdm(addDays(today, d)), key = String(d);
  return (
    <>
      {tile(order[0])}
      <button
        type="button"
        className="sp-tb sp-more"
        data-day={key}
        data-first={rest[0].id}
        aria-label={`${rest.length} more ${d === "late" ? "late renewals" : `on ${when}`}: ${rest.map((x) => x.displayName).join(", ")}`}
        onClick={() => onMore(rest[0].id, key)}
      >
        <span className="sp-mo">+{rest.length}</span><span className="sp-ta">more</span>
      </button>
    </>
  );
}

const CHEV = (d: string) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const GHOST_DAYS = [2, 6, 11, 17, 23, 28];

export function Calendar({ st, cal, today, sel, fresh, endedMonthly, onPick }: {
  st: View; cal: Cal; today: string; sel: number | null; fresh: ReadonlySet<number>; endedMonthly: number;
  onPick: (id: number, kb: boolean, touch: boolean) => void;
}) {
  const [hov, setHov] = useState<Hover>(null);
  const animate = useRef(true);
  const strip = useRef<HTMLDivElement>(null);
  const [fl, setFl] = useState({ r: true, l: false, show: false, atStart: true, atEnd: false });

  const ghost = st === "disconnected" || st === "nothing" || (st === "scanning" && !cal.items.length && !cal.late.length);
  const n = cal.items.length + cal.reps.length;
  const none = !n && !cal.tr.length && !cal.late.length;
  const sum = cal.items.reduce((a, s) => a + (s.amountCents || 0), 0) + cal.reps.reduce((a, x) => a + (x.s.amountCents || 0), 0);
  const unk = cal.items.filter((s) => s.amountCents == null).length;
  const msg = ghost ? (st === "disconnected" ? "Renewals will land here, each on its date" : st === "nothing" ? "Nothing yet. Renewals will land here, each on its date" : "Renewals land here as they're found") : none ? "Nothing renews in the next 30 days" : "";
  const sub = ghost ? (st === "disconnected" ? "Not connected" : st === "nothing" ? "Nothing found yet" : "Waiting for the first one")
    : none ? "Nothing renews in this window"
    : [n ? `${plural(n, "renewal", "renewals")} · about ${rs(sum)}${unk ? ` and ${plural(unk, "amount", "amounts")} unknown` : ""}` : "", cal.tr.length ? (cal.tr.length === 1 ? "1 trial ends" : `${cal.tr.length} trials end`) : ""].filter(Boolean).join(" · ");

  /* the summary line: the default, or whatever is hovered / focused */
  const base = sumDefault(st, cal, today, endedMonthly);
  const row = (id: number) => cal.subs.find((s) => s.id === id) ?? cal.trials.find((s) => s.id === id);
  const hovered = !hov ? null : "day" in hov ? sumDay(hov.day, cal, today) : (() => { const s = row(hov.id); return s ? sumFor(s, hov.rep, today) : null; })();
  const shown = hovered ?? base;

  /* edge fades, step buttons and the late cell's width follow the strip's scroll position */
  const measure = () => {
    const t = strip.current; if (!t) return;
    const max = t.scrollWidth - t.clientWidth;
    const next = { r: t.scrollLeft < max - 2, l: t.scrollLeft > 2, show: max > 2, atStart: t.scrollLeft <= 2, atEnd: t.scrollLeft >= max - 2 };
    setFl((p) => (p.r === next.r && p.l === next.l && p.show === next.show && p.atStart === next.atStart && p.atEnd === next.atEnd ? p : next));
    const late = t.querySelector<HTMLElement>("#sp-tlate");
    t.style.setProperty("--lw", `${late ? late.offsetWidth : 0}px`);
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const t = strip.current; if (!t) return;
    let drag: { x: number; left: number } | null = null;
    const down = (e: PointerEvent) => { if (e.pointerType !== "mouse" || e.button || (e.target as HTMLElement).closest("button")) return; drag = { x: e.clientX, left: t.scrollLeft }; };
    const move = (e: PointerEvent) => { if (!drag) return; if (Math.abs(e.clientX - drag.x) > 3) t.classList.add("sp-drag"); t.scrollLeft = drag.left - (e.clientX - drag.x); };
    const up = () => { t.classList.remove("sp-drag"); drag = null; };
    t.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    t.addEventListener("scroll", measure, { passive: true }); window.addEventListener("resize", measure);
    void document.fonts?.ready?.then(measure);
    return () => { t.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); t.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); };
  // measure only reads refs and sets state through functional updates
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const step = (dir: number) => { const t = strip.current; t?.scrollBy?.({ left: dir * t.clientWidth * 0.7, behavior: reduced() ? "auto" : "smooth" }); };

  /* hover and focus, delegated from the strip */
  const target = (el: EventTarget | null, withDots: boolean) => (el instanceof Element ? el.closest<HTMLElement>(withDots ? "[data-hp], .sp-rp, [data-day]" : "[data-hp], [data-day]") : null);
  const hoverOf = (el: HTMLElement): Hover => (el.dataset.day != null ? { day: el.dataset.day } : { id: Number(el.dataset.hp ?? el.dataset.id), rep: el.dataset.rep != null ? Number(el.dataset.rep) : null });
  const over = (e: RPointerEvent) => { if (e.pointerType === "touch") return; const el = target(e.target, true); if (!el) return; animate.current = true; setHov(hoverOf(el)); };
  const out = (e: RPointerEvent) => { if (e.pointerType === "touch") return; if (!target(e.target, true) || target(e.relatedTarget, true)) return; animate.current = true; setHov(null); };
  const picked = (id: number, kb: boolean, touch: boolean) => { if (touch) { animate.current = true; setHov({ id, rep: null }); } onPick(id, kb, touch); };
  const tile = (s: Row) => <Tile key={s.id} s={s} sel={sel} fresh={fresh} onPick={picked} />;
  const more = (id: number, key: string) => { onPick(id, false, false); setHov({ day: key }); };

  const cols = [];
  for (let d = 0; d <= 30; d++) {
    const iso = addDays(today, d), dt = day(iso), dow = dt.getUTCDay(), dn = dt.getUTCDate();
    const here = cal.items.filter((s) => s.daysUntilDue === d), tri = cal.tr.filter((t) => t.daysLeft === d), rp = cal.reps.filter((x) => x.d === d);
    const top = d === 0 ? "Today" : dn === 1 ? MONS[dt.getUTCMonth()] : "";
    const has = here.length || tri.length || rp.length;
    cols.push(
      <div key={d} className={`sp-tc${d === 0 ? " sp-today" : ""}${has ? " sp-has" : ""}${dow === 0 || dow === 6 ? " sp-we" : ""}`}>
        <span className="sp-mr">{top}</span>
        <div className="sp-sk2">
          <DayStack list={[...tri, ...here]} d={d} today={today} tile={tile} onMore={more} />
          {rp.map((x) => <span key={`${x.s.id}-${d}`} className={`sp-rp${x.s.id === sel ? " sp-sel" : ""}`} data-id={x.s.id} data-rep={d} aria-hidden="true" onClick={() => picked(x.s.id, false, false)} />)}
          {ghost && GHOST_DAYS.includes(d) && <span className="sp-gh" aria-hidden="true"><i /></span>}
        </div>
        <i className="sp-tk" /><b className="sp-dn">{dn}</b>
      </div>,
    );
  }

  return (
    <div className="sp-hero-cal" id="sp-hcal">
      <div className="sp-cal-h">
        <h2 className="sp-cal-t">Next 30 days</h2>
        <p className="sp-cal-s">{sub}</p>
        <div className="sp-bsteps" hidden={!fl.show}>
          <button type="button" className="sp-bstep" aria-label="Earlier days" disabled={fl.atStart} onClick={() => step(-1)}>{CHEV("M15 6l-6 6 6 6")}</button>
          <button type="button" className="sp-bstep" aria-label="Later days" disabled={fl.atEnd} onClick={() => step(1)}>{CHEV("M9 6l6 6-6 6")}</button>
        </div>
      </div>
      <div
        className="sp-tw"
        onPointerOver={over}
        onPointerOut={out}
        onFocus={(e) => { const el = target(e.target, false); if (el) { animate.current = false; setHov(hoverOf(el)); } }}
        onBlur={(e) => { if (target(e.target, false)) { animate.current = false; setHov(null); } }}
      >
        <div className="sp-tstrip" id="sp-tstrip" ref={strip} role="group" aria-label="Renewals in the next 30 days" data-r={String(fl.r)} data-l={String(fl.l)}>
          {cal.late.length > 0 && (
            <div className="sp-tl-late" id="sp-tlate">
              <span className="sp-mr">Late</span>
              <div className="sp-sk2"><DayStack list={cal.late} d="late" today={today} tile={tile} onMore={more} /></div>
              <i className="sp-tk" />
              <span className="sp-lt-l">{[...new Set(cal.late.map((r) => `${plural(-(r.daysUntilDue as number), "day", "days")} late`))].join(", ")}</span>
            </div>
          )}
          <div className="sp-tl-days">{cols}</div>
        </div>
        {msg && <p className="sp-nob">{msg}</p>}
      </div>
      <SummaryLine sum={shown} animate={animate.current} />
    </div>
  );
}
