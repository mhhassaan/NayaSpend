import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type Lenis from "lenis";
import { landingArt } from "./art";
import { TOUR_CARDS } from "./content";
import { clamp, easeOut } from "./hooks";
import { Reveal } from "./Reveal";
import { cx } from "./primitives";
import "./Tour.css";

/** The scroll path's height (--lane): the pinned stage sits just below it, since the header scrolls away. */
const laneHeight = (el: Element) => document.querySelector<HTMLElement>(".nlane")?.offsetHeight || parseFloat(getComputedStyle(el).getPropertyValue("--lane")) || 70; // the lane element includes the notch inset
/** How far an illustration drifts against its card, in px, from one side of the screen to the other. */
const DRIFT = 24;
const N = TOUR_CARDS.length;

type Metrics = { start: number; max: number; width: number; step: number; lefts: number[]; cardWidth: number };
const EMPTY: Metrics = { start: 0, max: 0, width: 0, step: 1, lefts: [], cardWidth: 0 };

/**
 * Six full-bleed cards in a row. On a roomy screen the section pins under the header and the row slides sideways as the
 * page scrolls, from the first card to the last, then the page carries on. With reduced motion, or when the pinned view
 * would not fit the window, it is a plain row that scrolls sideways with snapping.
 */
export function Tour({ reduce, lenis }: { reduce: boolean; lenis: RefObject<Lenis | null> }) {
  const section = useRef<HTMLElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const cards = useRef<HTMLUListElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const prev = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const metrics = useRef<Metrics>(EMPTY);
  const mode = useRef(false);
  const paint = useRef<() => void>(() => undefined);
  const [pinned, setPinned] = useState(false);

  useLayoutEffect(() => {
    const sec = section.current, box = inner.current, tr = track.current, ul = cards.current, spacer = run.current;
    if (!sec || !box || !tr || !ul || !spacer) return;
    const arts = [...ul.querySelectorAll<HTMLElement>(".tour-art")];
    const items = [...ul.children] as HTMLElement[];
    let last = { shown: -1, fill: "", prevOff: "", nextOff: "" };

    const measure = () => {
      const HEADER = laneHeight(sec), width = tr.clientWidth, max = Math.round(ul.offsetWidth - width);
      const fits = !reduce && width > 0 && max > 8 && box.offsetHeight <= window.innerHeight - HEADER;
      mode.current = fits;
      spacer.style.height = fits ? `${max}px` : "0px";
      setPinned(fits);
      const cardWidth = items[0]?.offsetWidth ?? 0;
      const gap = parseFloat(getComputedStyle(ul).columnGap) || 0;
      metrics.current = { start: sec.getBoundingClientRect().top + window.scrollY - HEADER, max, width, step: Math.max(1, cardWidth + gap), lefts: items.map(li => li.offsetLeft), cardWidth };
    };

    const render = () => {
      const m = metrics.current;
      let x: number;
      if (mode.current) {
        x = clamp((window.scrollY - m.start) / Math.max(1, m.max)) * m.max;
        ul.style.transform = `translate3d(${-x.toFixed(2)}px,0,0)`;
        const half = m.width / 2;
        arts.forEach((img, i) => {
          const d = clamp((m.lefts[i] + m.cardWidth / 2 - x - half) / half, -1, 1);
          img.style.transform = `translate3d(calc(-50% + ${(-d * DRIFT).toFixed(1)}px),0,0)`;
        });
      } else {
        x = tr.scrollLeft;
      }
      const max = mode.current ? m.max : Math.max(0, tr.scrollWidth - tr.clientWidth);
      const shown = x >= max - 2 ? N : Math.min(N, Math.round(x / m.step) + 1);
      if (shown !== last.shown && count.current) { count.current.textContent = `${shown} of ${N}`; last.shown = shown; }
      const share = clamp(tr.clientWidth / Math.max(1, ul.offsetWidth), 0, 1);
      const bar = `translateX(${((max > 0 ? x / max : 0) * (1 - share) * 100).toFixed(2)}%) scaleX(${share.toFixed(3)})`;
      if (bar !== last.fill && fill.current) { fill.current.style.transform = bar; last.fill = bar; }
      const prevOff = String(x <= 2), nextOff = String(x >= max - 2);
      if (prevOff !== last.prevOff) { prev.current?.setAttribute("aria-disabled", prevOff); last.prevOff = prevOff; }
      if (nextOff !== last.nextOff) { next.current?.setAttribute("aria-disabled", nextOff); last.nextOff = nextOff; }
    };
    paint.current = render;
    const refresh = () => {
      const was = mode.current;
      measure();
      if (was && !mode.current) { ul.style.transform = ""; arts.forEach(img => { img.style.transform = ""; }); }
      render();
    };

    let queued = 0;
    const schedule = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; render(); }); };
    refresh();
    tr.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", refresh);
    window.addEventListener("scroll", schedule, { passive: true });
    // the page's other sections load and settle above this one, so watch the whole column too
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refresh);
    ro?.observe(tr); ro?.observe(box);
    if (sec.parentElement) ro?.observe(sec.parentElement);

    // Lenis owns the scroll position when it is active: take it frame by frame from there
    let offLenis: (() => void) | undefined, bind = 0;
    bind = requestAnimationFrame(() => {
      const l = lenis.current;
      if (l && typeof l.on === "function") {
        window.removeEventListener("scroll", schedule);
        offLenis = l.on("scroll", render);
      }
    });
    return () => {
      cancelAnimationFrame(queued); cancelAnimationFrame(bind); offLenis?.(); ro?.disconnect();
      tr.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", refresh); window.removeEventListener("scroll", schedule);
      ul.style.transform = ""; arts.forEach(img => { img.style.transform = ""; });
      mode.current = false; paint.current = () => undefined;
    };
  }, [reduce, lenis]);

  // on mount `pinned` flips after measuring; the class change needs one more pass
  useEffect(() => { paint.current(); }, [pinned]);

  const go = useCallback((dir: 1 | -1) => {
    const m = metrics.current, tr = track.current;
    if (!tr) return;
    if (!mode.current) { tr.scrollBy({ left: dir * m.step, behavior: reduce ? "auto" : "smooth" }); return; }
    const x = clamp((window.scrollY - m.start) / Math.max(1, m.max)) * m.max;
    const to = m.start + clamp((Math.round(x / m.step) + dir) * m.step, 0, m.max);
    if (lenis.current) lenis.current.scrollTo(to, { duration: 1, easing: easeOut });
    else window.scrollTo({ top: to, behavior: reduce ? "auto" : "smooth" });
  }, [lenis, reduce]);
  const press = (dir: 1 | -1) => (e: React.MouseEvent<HTMLButtonElement>) => { if (e.currentTarget.getAttribute("aria-disabled") !== "true") go(dir); };

  return <section ref={section} className={cx("tour", pinned && "pinned")} id="experience" aria-labelledby="tour-title">
    <div className="tour-stage">
      <div ref={inner} className="tour-in">
        <div className="wrap">
          <Reveal as="h2" className="sh" id="tour-title">Your month, <em>done for you.</em></Reveal>
          <Reveal as="p" className="sl" delay={70}>Six things NayaSpend takes off your plate.</Reveal>
        </div>
        <div ref={track} className="tour-track">
          <ul ref={cards} className="tour-cards">
            {TOUR_CARDS.map((card, i) => <li key={card.art} className={`tour-card tc${i + 1}`}>
              <span className="tour-lab">{card.label}</span>
              <p className="tour-st"><b>{card.bold}</b> {card.rest}</p>
              <img className="tour-art" src={landingArt(card.art)} alt="" width={card.width} height={560} loading="lazy" decoding="async" draggable={false} />
            </li>)}
          </ul>
        </div>
        <div className="wrap"><div className="tour-ctl">
          <button ref={prev} type="button" className="tour-rb" aria-label="Previous card" aria-disabled="true" onClick={press(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg></button>
          <button ref={next} type="button" className="tour-rb" aria-label="Next card" aria-disabled="false" onClick={press(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
          <div className="tour-prog" aria-hidden="true"><i ref={fill} /></div>
          <span ref={count} className="tour-cnt" aria-live="off">1 of {N}</span>
        </div></div>
      </div>
    </div>
    <div ref={run} className="tour-run" aria-hidden="true" />
  </section>;
}
