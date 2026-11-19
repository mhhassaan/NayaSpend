import { useEffect, useRef, type RefObject } from "react";
import type Lenis from "lenis";
import { landingArt } from "./art";
import { clamp, easeOut } from "./hooks";

/**
 * A replacement scrollbar: a gradient track, a running mascot, a click that glides the page to that point
 * and a drag that follows the pointer. It appears below the hero and leaves before the footer.
 */
export function ScrollMascotBar({ reduce, lenis }: { reduce: boolean; lenis: RefObject<Lenis | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  const press = useRef({ down: false, moved: false, startY: 0 });
  const footer = () => document.querySelector<HTMLElement>(".finc");
  const maxY = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  // the bar spans the page down to where the footer begins
  const range = () => { const f = footer(); return Math.max(1, f ? f.getBoundingClientRect().top + window.scrollY - window.innerHeight * .55 : maxY()); };

  useEffect(() => {
    const target = bar.current;
    if (!target) return;
    const fill = target.querySelector<HTMLElement>(".trk b")!, thumb = target.querySelector<HTMLElement>(".thumb")!, figure = target.querySelector<HTMLElement>(".thumb span")!;
    let last = window.scrollY, idle = 0;
    const paint = () => {
      const heroHeight = document.getElementById("hero")?.offsetHeight ?? window.innerHeight;
      const footerTop = footer()?.getBoundingClientRect().top ?? Infinity;
      target.classList.toggle("show", window.scrollY > heroHeight * .75 && footerTop > window.innerHeight * .8);
      const p = clamp(window.scrollY / range());
      target.setAttribute("aria-valuenow", String(Math.round(p * 100)));
      fill.style.transform = `scaleY(${p})`;
      thumb.style.transform = `translateY(${p * target.clientHeight}px)`;
      if (!reduce && window.scrollY !== last) {
        target.classList.add("run");
        figure.style.transform = `rotate(${clamp((window.scrollY - last) / 40, -1, 1) * 14}deg)`;
        window.clearTimeout(idle);
        idle = window.setTimeout(() => { target.classList.remove("run"); figure.style.transform = ""; }, 160);
      }
      last = window.scrollY;
    };
    paint();
    window.addEventListener("scroll", paint, { passive: true });
    window.addEventListener("resize", paint);
    return () => { window.clearTimeout(idle); window.removeEventListener("scroll", paint); window.removeEventListener("resize", paint); };
  }, [reduce]);

  const at = (event: React.PointerEvent) => {
    const rect = bar.current!.getBoundingClientRect();
    return clamp(rect.height ? (event.clientY - rect.top) / rect.height : 0) * range();
  };
  /** a click glides there; a drag (or a key press) moves at once */
  const glide = (y: number) => {
    const to = clamp(y, 0, maxY());
    if (lenis.current) lenis.current.scrollTo(to, { duration: 1.15, easing: easeOut });
    else window.scrollTo({ top: to, behavior: reduce ? "auto" : "smooth" });
  };
  const jump = (y: number) => {
    const to = clamp(y, 0, maxY());
    if (lenis.current) lenis.current.scrollTo(to, { immediate: true }); else window.scrollTo({ top: to });
  };
  const release = () => { press.current.down = false; press.current.moved = false; bar.current?.classList.remove("drag"); };

  return <div ref={bar} className="sbar" role="scrollbar" aria-label="Page scroll position" aria-controls="top" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} tabIndex={0}
    onPointerDown={event => {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not an active pointer */ }
      press.current = { down: true, moved: false, startY: event.clientY };
      glide(at(event));
    }}
    onPointerMove={event => {
      const state = press.current;
      if (!state.down) return;
      if (!state.moved && Math.abs(event.clientY - state.startY) > 4) { state.moved = true; bar.current?.classList.add("drag"); }
      if (state.moved) jump(at(event));
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
    onKeyDown={event => {
      const y = window.scrollY, h = window.innerHeight;
      const keys: Record<string, number> = { ArrowDown: y + 80, ArrowUp: y - 80, PageDown: y + h, PageUp: y - h, Home: 0, End: range() };
      if (event.key in keys) { event.preventDefault(); jump(keys[event.key]); }
    }}>
    <i className="trk" aria-hidden="true"><b /></i>
    <div className="thumb" aria-hidden="true"><span>
      <img className="mimg rf1" src={landingArt("mascot-runner-1")} alt="" width={142} height={200} />
      <img className="mimg rf2" src={landingArt("mascot-runner-2")} alt="" width={142} height={200} />
    </span></div>
  </div>;
}
