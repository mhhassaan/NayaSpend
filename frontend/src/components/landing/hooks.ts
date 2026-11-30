import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 4);
/** Uneven stagger for a group of reveals: a wave, not a metronome. */
const STAGGER = [0, 70, 130, 180, 220, 260];
export const stagger = (i: number) => `${STAGGER[Math.min(i, STAGGER.length - 1)]}ms`;

const IN_VIEW: IntersectionObserverInit = { threshold: .18, rootMargin: "0px 0px -6% 0px" };

/** `seen` turns true the first time the element scrolls into view, and stays true. */
export function useSeen<T extends Element>(options: IntersectionObserverInit = IN_VIEW) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); io.disconnect(); } }, options);
    io.observe(el);
    return () => io.disconnect();
  }, [seen, options]);
  return [ref, seen] as const;
}

/** Turns true once web fonts are ready and two frames have painted, so the hero entrance starts from a settled layout. */
export function useArmed() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    let frame = 0, live = true;
    (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (!live) return;
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setArmed(true)); });
    });
    return () => { live = false; cancelAnimationFrame(frame); };
  }, []);
  return armed;
}

type LiveOptions = { enabled: boolean; first?: number; threshold?: number };

/**
 * A demo loop that only runs when it should: while the element is on screen, while the mouse is not over it and focus is
 * not inside it, and only until `stop()` is called (the visitor's first interaction, which ends it for good).
 * `step(n)` may be async; the next one is scheduled `ms` after it settles.
 */
export function useLive(ref: RefObject<HTMLElement>, step: (n: number) => Promise<void> | void, ms: number, { enabled, first = 1200, threshold = .35 }: LiveOptions) {
  const stepRef = useRef(step);
  useEffect(() => { stepRef.current = step; });
  const live = useRef({ stopped: false, n: 0, timer: 0 });
  const stop = useCallback(() => { live.current.stopped = true; window.clearTimeout(live.current.timer); }, []);

  useEffect(() => {
    const el = ref.current, s = live.current;
    if (!el || !enabled || s.stopped) return;
    let visible = false, hold = false, running = false, io: IntersectionObserver | undefined;
    const go = (delay: number) => {
      window.clearTimeout(s.timer);
      if (s.stopped || !visible || hold) return;
      s.timer = window.setTimeout(() => {
        if (s.stopped || !visible || hold) return;
        if (document.hidden) { go(ms); return; }
        running = true;
        Promise.resolve().then(() => stepRef.current(s.n++)).catch(() => undefined).then(() => { running = false; go(ms); });
      }, delay);
    };
    const hover = (on: boolean) => (e: PointerEvent) => { if (e.pointerType !== "mouse") return; hold = on; if (on) window.clearTimeout(s.timer); else if (!running) go(700); };
    const focus = (on: boolean) => () => { hold = on; if (on) window.clearTimeout(s.timer); else if (!running) go(700); };
    const enter = hover(true), leave = hover(false), focusIn = focus(true), focusOut = focus(false);
    if (typeof IntersectionObserver === "undefined") { visible = true; go(first); }
    else {
      io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) go(s.n ? 500 : first); else window.clearTimeout(s.timer); }, { threshold });
      io.observe(el);
    }
    el.addEventListener("pointerenter", enter); el.addEventListener("pointerleave", leave);
    el.addEventListener("focusin", focusIn); el.addEventListener("focusout", focusOut);
    return () => {
      window.clearTimeout(s.timer); io?.disconnect();
      el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focusin", focusIn); el.removeEventListener("focusout", focusOut);
    };
  }, [ref, enabled, ms, first, threshold]);
  return stop;
}

const IDLE_MS = 8000;
/**
 * Calls `reset` once the visitor has left a demo alone for 8 s. Call the returned `arm` after each interaction.
 * It waits while keyboard focus is still inside the tile.
 */
export function useIdleReset(tile: RefObject<HTMLElement>, reset: () => void) {
  const resetRef = useRef(reset);
  useEffect(() => { resetRef.current = reset; });
  const timer = useRef(0);
  const arm = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(function fire() {
      const active = document.activeElement;
      let typing = false;
      try { typing = !!active && !!tile.current?.contains(active) && active.matches(":focus-visible"); } catch { /* old engines lack :focus-visible */ }
      if (typing) { timer.current = window.setTimeout(fire, IDLE_MS); return; }
      resetRef.current();
    }, IDLE_MS);
  }, [tile]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return arm;
}

/** The page takes its colours from the local time of day. */
export function timeOfDayTheme(date = new Date()) {
  const h = date.getHours();
  return h >= 5 && h < 12 ? "dawn" : h >= 12 && h < 17 ? "lavender" : "sunset";
}

/** Three colour fields behind the page drift with scroll progress (transform only). */
const AURA_PATH: [number, number, number, number][] = [[88, 8, 14, 78], [8, 86, 90, 18], [70, 96, 38, 40]];
export function useAura(root: RefObject<HTMLElement>, reduce: boolean) {
  useEffect(() => {
    const blobs = [...(root.current?.querySelectorAll<HTMLElement>(".aura i") ?? [])];
    if (!blobs.length) return;
    const place = (p: number) => blobs.forEach((b, k) => {
      const [x0, y0, x1, y1] = AURA_PATH[k];
      const wobble = Math.sin(p * Math.PI * (2 + k)) * 7;
      b.style.transform = `translate3d(${(x0 + (x1 - x0) * p + wobble).toFixed(2)}vw,${(y0 + (y1 - y0) * p - wobble * .6).toFixed(2)}vh,0)`;
    });
    if (reduce) { place(.25); return; }
    let queued = false;
    const update = () => {
      queued = false;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      place(max > 0 ? clamp(window.scrollY / max) : 0);
    };
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => { window.removeEventListener("scroll", schedule); window.removeEventListener("resize", update); };
  }, [root, reduce]);
}
