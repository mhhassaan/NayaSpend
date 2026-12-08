import { useEffect, useRef } from "react";
import Lenis from "lenis";

/** Smooth scrolling for the landing and legal pages (off for reduced motion). Hash links glide to `anchorOffset` px from the top. */
export function useLenis(reduce: boolean, anchorOffset: number | (() => number) = -70) {
  const instance = useRef<Lenis | null>(null);
  useEffect(() => {
    if (reduce || typeof window.matchMedia !== "function" || typeof ResizeObserver === "undefined" || typeof requestAnimationFrame === "undefined") return;
    const lenis = new Lenis({ lerp: .09, wheelMultiplier: .9, anchors: { offset: typeof anchorOffset === "function" ? anchorOffset() : anchorOffset } });
    instance.current = lenis;
    let frame = requestAnimationFrame(function raf(time) {
      lenis.raf(time);
      frame = requestAnimationFrame(raf);
    });
    return () => { cancelAnimationFrame(frame); lenis.destroy(); instance.current = null; };
  }, [reduce]);
  return instance;
}
