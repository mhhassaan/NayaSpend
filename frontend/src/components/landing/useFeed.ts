import { useEffect, useRef, useState, type RefObject } from "react";
import { FOOD_PLAN, formatRs, INITIAL_ROWS, PURCHASES, type Purchase } from "./content";
import { easeOut } from "./hooks";

const FEED_ROWS = 4;
const CYCLE_MS = 6600;

export type FeedRow = { key: number; purchase: Purchase; slot: number; visible: boolean; fresh: boolean };

/**
 * The hero story: a payment lands on the NayaPay phone, then arrives in the web dashboard.
 * The new row slides in at the top, older rows move down a slot, and the last one fades out.
 */
export function useFeed(reduce: boolean, scene: RefObject<HTMLElement>) {
  const [rows, setRows] = useState<FeedRow[]>(() => INITIAL_ROWS.map((purchase, slot) => ({ key: slot, purchase, slot, visible: true, fresh: false })));
  const [shown, setShown] = useState<Purchase>(PURCHASES[0]);
  const check = useRef<HTMLDivElement>(null);
  const planText = useRef<HTMLElement>(null);

  useEffect(() => {
    if (reduce || typeof IntersectionObserver === "undefined" || !scene.current) return;
    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => { const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
    let alive = true, next = 0, keys = INITIAL_ROWS.length, left: number = FOOD_PLAN.left, first = true, loop = 0, frame = 0;

    const tickPlan = (from: number, to: number) => {
      const t0 = performance.now();
      const step = (now: number) => {
        if (!alive) return;
        const p = Math.min(1, (now - t0) / 720), v = Math.round(from + (to - from) * easeOut(p));
        if (planText.current) planText.current.textContent = `${formatRs(v)} left`;
        scene.current?.querySelector<SVGCircleElement>(".wc.plan .mring .p")?.style.setProperty("stroke-dashoffset", String(100 - 100 * (FOOD_PLAN.limit - v) / FOOD_PLAN.limit));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    const cycle = () => {
      const purchase = PURCHASES[next++ % PURCHASES.length];
      setShown(purchase);
      // the check pops in, holds, then eases away before the next payment
      const tick = check.current;
      if (tick?.animate) {
        tick.getAnimations().forEach(a => a.cancel());
        tick.animate([{ opacity: 0, transform: "scale(.5)" }, { opacity: 1, transform: "scale(1.12)", offset: .6 }, { opacity: 1, transform: "none" }], { duration: 560, easing: "cubic-bezier(.23,1,.32,1)", fill: "forwards" });
        later(() => tick.animate?.([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.92)" }], { duration: 280, easing: "ease-out", fill: "forwards" }), 4900);
      }
      later(() => {
        const key = keys++;
        setRows(r => [{ key, purchase, slot: -1, visible: false, fresh: true }, ...r]);
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
          if (!alive) return;
          setRows(r => r.map((row, slot) => ({ ...row, slot, visible: slot < FEED_ROWS })));
          later(() => setRows(r => r.slice(0, FEED_ROWS)), 720);
          if (purchase.food) { let to = left - purchase.amount; if (to < FOOD_PLAN.floor) to = FOOD_PLAN.left; tickPlan(left, to); left = to; }
        }); });
        later(() => setRows(r => r.map(row => row.key === key ? { ...row, fresh: false } : row)), 1800);
      }, 1100);
    };

    const start = () => { if (loop) return; if (first) { first = false; later(cycle, 1500); } loop = window.setInterval(() => { if (!document.hidden) cycle(); }, CYCLE_MS); };
    const stop = () => { window.clearInterval(loop); loop = 0; };
    const io = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()), { threshold: .2 });
    io.observe(scene.current);
    return () => { alive = false; io.disconnect(); stop(); cancelAnimationFrame(frame); timers.forEach(clearTimeout); };
  }, [reduce, scene]);

  return { rows, shown, check, planText };
}
