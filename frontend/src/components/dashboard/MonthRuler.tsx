import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { monthName, shiftMonth } from "./model";

// Month picker (decided 2026-11-27, round 12f): month names with that month's spending under
// each, the selected month snapped to the centre, and the next six months shown faintly on the
// right so the band is never half empty. Drag (with momentum), scroll, the arrow buttons, a click
// or the keyboard all move it; the month changes once it settles.

const AHEAD = 6;
const SETTLE_MS = 170;
const project = (v: number, rate = 0.995) => ((v / 1000) * rate) / (1 - rate); // Apple's momentum projection
const whole = (cents: number) => Math.round(cents / 100).toLocaleString("en");
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function MonthRuler({ month, first, now, spend, onChange }: { month: string; first: string; now: string; spend: Record<string, number | undefined>; onChange: (month: string) => void }) {
  const months = useMemo(() => {
    const out: string[] = [];
    for (let m = first; m <= now; m = shiftMonth(m, 1)) out.push(m);
    return out;
  }, [first, now]);
  const ahead = useMemo(() => Array.from({ length: AHEAD }, (_, i) => shiftMonth(now, i + 1)), [now]);
  const last = months.length - 1;
  const known = months.map((m) => spend[m]).filter((v): v is number => v !== undefined);
  const lo = Math.min(...known, Infinity), hi = Math.max(...known, 0);
  // Bars show the difference between months, so they scale from the lowest month, not from zero.
  const scale = (v: number) => 0.16 + (0.84 * (v - lo)) / Math.max(1, hi - lo);
  const W = Math.max(66, Math.ceil(Math.max(0, ...known.map((v) => whole(v).length)) * 6.6 + 18));

  const tr = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const own = useRef(false); // the next month change came from the ruler itself: don't jump the scroll
  const [live, setLive] = useState(month);
  const index = Math.max(0, months.indexOf(month));

  const scrollTo = (i: number, smooth: boolean) => {
    const el = tr.current;
    if (!el) return;
    const left = i * W;
    if (smooth && !reduced() && typeof el.scrollTo === "function") el.scrollTo({ left, behavior: "smooth" });
    else el.scrollLeft = left;
  };
  const commit = (i: number, smooth = true) => {
    const target = Math.max(0, Math.min(last, i));
    scrollTo(target, smooth);
    setLive(months[target]);
    if (months[target] !== month) { own.current = true; onChange(months[target]); }
  };

  // Follow month changes made elsewhere (the "Back to" button, the compare panel).
  useLayoutEffect(() => {
    setLive(month);
    if (own.current) { own.current = false; return; }
    scrollTo(index, false);
    // Only the month, ruler width and length should re-centre it; scrollTo/index follow from those.
  }, [month, W, months.length]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const onResize = () => scrollTo(Math.max(0, months.indexOf(live)), false);
    addEventListener("resize", onResize);
    return () => removeEventListener("resize", onResize);
  });

  // Vertical wheel scrolls the ruler sideways; needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const el = tr.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY; } };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function onScroll() {
    const el = tr.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / W);
    setLive(months[Math.max(0, Math.min(last, i))]);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const at = Math.round(el.scrollLeft / W);
      if (at > last) scrollTo(last, true); // past this month: ease back
      else if (months[at] && months[at] !== month) { own.current = true; onChange(months[at]); }
    }, SETTLE_MS);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = ({ ArrowRight: 1, ArrowLeft: -1, PageUp: -12, PageDown: 12 } as Record<string, number>)[e.key];
    if (step) { e.preventDefault(); commit(index + step, false); }
    else if (e.key === "Home") { e.preventDefault(); commit(0, false); }
    else if (e.key === "End") { e.preventDefault(); commit(last, false); }
  }

  // Mouse drag with momentum; touch and trackpads scroll natively.
  const drag = useRef<{ x: number; left: number; h: [number, number][]; moved: boolean } | null>(null);
  const dragged = useRef(false);
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || e.button !== 0 || !tr.current) return;
    drag.current = { x: e.clientX, left: tr.current.scrollLeft, h: [[performance.now(), e.clientX]], moved: false };
    dragged.current = false;
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current, el = tr.current;
    if (!d || !el) return;
    if (!d.moved && Math.abs(e.clientX - d.x) > 4) { d.moved = true; dragged.current = true; el.setPointerCapture?.(e.pointerId); el.dataset.drag = "1"; }
    if (!d.moved) return;
    el.scrollLeft = d.left - (e.clientX - d.x);
    d.h.push([performance.now(), e.clientX]);
    if (d.h.length > 6) d.h.shift();
  }
  function onPointerUp() {
    const d = drag.current, el = tr.current;
    drag.current = null;
    if (!d || !el || !d.moved) return;
    delete el.dataset.drag;
    const h = d.h, v = h.length > 1 ? ((h[h.length - 1][1] - h[0][1]) / Math.max(1, h[h.length - 1][0] - h[0][0])) * 1000 : 0;
    scrollTo(Math.max(0, Math.min(last, Math.round((el.scrollLeft - project(v)) / W))), true);
  }

  const liveIndex = Math.max(0, months.indexOf(live));
  return (
    <div className="nd-ruler" style={{ "--W": `${W}px` } as CSSProperties}>
      <button type="button" className="nd-step" aria-label="Previous month" disabled={liveIndex === 0} onClick={() => commit(liveIndex - 1)}>
        <Chevron left />
      </button>
      <div className="nd-ruler-win">
        <div
          ref={tr}
          className="nd-ruler-track"
          role="listbox"
          aria-label="Month"
          tabIndex={0}
          aria-activedescendant={`nd-m-${live}`}
          onScroll={onScroll}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="nd-sp" aria-hidden="true" />
          {months.map((m, i) => {
            const v = spend[m];
            return (
              <div
                key={m}
                id={`nd-m-${m}`}
                role="option"
                aria-selected={m === live}
                aria-label={`${monthName(m)} ${m.slice(0, 4)}${v !== undefined ? `, Rs. ${whole(v)} spent` : ""}`}
                className={`nd-m${m === now ? " is-now" : ""}`}
                data-y={m.endsWith("-01") ? m.slice(0, 4) : undefined}
                onClick={() => { if (!dragged.current) commit(i); }}
              >
                <b>{monthName(m, true)}</b>
                <i style={{ "--v": v !== undefined ? scale(v).toFixed(3) : 0.16 } as CSSProperties} />
                <small>{v !== undefined ? whole(v) : "—"}</small>
              </div>
            );
          })}
          {ahead.map((m) => (
            <div key={m} className="nd-m is-ahead" aria-hidden="true" data-y={m.endsWith("-01") ? m.slice(0, 4) : undefined}>
              <b>{monthName(m, true)}</b>
              <i />
              <small>&nbsp;</small>
            </div>
          ))}
          <span className="nd-sp" aria-hidden="true" />
        </div>
      </div>
      <button type="button" className="nd-step" aria-label="Next month" disabled={liveIndex === last} onClick={() => commit(liveIndex + 1)}>
        <Chevron />
      </button>
    </div>
  );
}

function Chevron({ left = false }: { left?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={left ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}
