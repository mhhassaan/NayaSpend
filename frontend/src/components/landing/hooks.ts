import { useEffect, useRef, useState, type RefObject } from "react";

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
