import { useEffect, type RefObject } from "react";
import { clamp } from "./hooks";

/*
 * The footer wordmark: nine letters scatter across the closing band and assemble as the visitor scrolls to the end.
 *
 * Assemble progress q is measured from the END of the page, so it always plays while the footer is in view:
 *   remaining = (page bottom scroll) - scrollY
 *   R         = max(band-to-page-end distance, 60% of the viewport)   (short pages and tall screens still get a real range)
 *   q         = 1 - remaining / R      q = 0 when the band's top enters the viewport, q = 1 exactly at the bottom
 * Each letter i runs t = (q - i * STAG) / span through smootherstep plus a small overshoot that settles to 0 as t reaches 1.
 * Scroll is read from the window, which Lenis drives natively, so it needs no Lenis import. Only translate / rotate / scale /
 * opacity / filter on the nine letters are written. Reduced motion: nothing attaches and the letters stay assembled.
 *
 * Once assembled, letters near a fine pointer lift and take their palette colour (a per-letter --k); touch does the same
 * while pressed and dragged.
 */
const STAG = .03, OVER = .04;

type Target = { tx: number; ty: number; r: number; s: number; o: number; b: number };

const rng = (seed: number) => () => {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const ease = (t: number) => {
  const e = t * t * t * (t * (t * 6 - 15) + 10);
  return e + OVER * Math.sin(Math.PI * clamp((t - .68) / .32));
};
const clearLetter = (l: HTMLElement) => {
  l.style.translate = ""; l.style.rotate = ""; l.style.scale = ""; l.style.opacity = ""; l.style.filter = ""; l.style.removeProperty("--sk");
};

export function useWordmark(card: RefObject<HTMLElement>, wordmark: RefObject<HTMLElement>, reduce: boolean) {
  useEffect(() => {
    const cardEl = card.current, wm = wordmark.current;
    if (!cardEl || !wm || reduce) return;
    const letters = [...wm.querySelectorAll<HTMLElement>(".wl")];
    const avoid = [...cardEl.querySelectorAll<HTMLElement>("[data-avoid]")];
    const N = letters.length, span = 1 - STAG * (N - 1), root = document.documentElement;
    let sc: Target[] = [], raf = 0, last = -1, assembled = true, live = true;

    // scatter targets, picked once per layout: stratified across the band's width, scored to stay out of the text blocks
    // (and away from each other). Same seed every time, so the arrangement is designed, not random.
    const layout = () => {
      if (!live) return;
      letters.forEach(clearLetter);
      const rand = rng(20261);
      const cr = cardEl.getBoundingClientRect(), W = cr.width, H = cr.height;
      const homes = letters.map(l => { const r = l.getBoundingClientRect(); return { x: r.left - cr.left + r.width / 2, y: r.top - cr.top + r.height / 2, w: r.width, h: r.height }; });
      const boxes = avoid.map(a => { const r = a.getBoundingClientRect(); return { l: r.left - cr.left - 14, t: r.top - cr.top - 10, r: r.right - cr.left + 14, b: r.bottom - cr.top + 10 }; });
      const order = letters.map((_, k) => k);
      for (let k = N - 1; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
      const chosen: { x: number; y: number }[] = [], fs = homes[0].h / .86 || 200;
      sc = new Array(N);
      for (let i = 0; i < N; i++) {
        let best: { pen: number; x: number; y: number; s: number } | null = null;
        const h = homes[i], slot = order[i];
        for (let tr = 0; tr < 70; tr++) {
          const s = .5 + rand() * .9; // scale .5 - 1.4
          const cx = clamp(((slot + .5 + (rand() - .5) * 1.7) / N) * W, W * .03, W * .97);
          const cy = clamp(H * (.04 + rand() * .92), H * .03, H * .97);
          const hw = h.w * s * .46, hh = h.h * s * .36;
          let pen = 0;
          for (const bx of boxes) {
            const ox = Math.min(cx + hw, bx.r) - Math.max(cx - hw, bx.l), oy = Math.min(cy + hh, bx.b) - Math.max(cy - hh, bx.t);
            if (ox > 0 && oy > 0) pen += ox * oy;
          }
          for (const c of chosen) {
            const d = Math.hypot(cx - c.x, cy - c.y), min = fs * .75;
            if (d < min) pen += (min - d) * (min - d) * .6;
          }
          pen += Math.max(0, fs * 1.1 - Math.hypot(cx - h.x, cy - h.y)) * 40; // dramatic: prefer targets far from home
          if (!best || pen < best.pen) best = { pen, x: cx, y: cy, s };
          if (pen === 0) break;
        }
        const b = best!;
        chosen.push(b);
        sc[i] = { tx: b.x - h.x, ty: b.y - h.y, r: (rand() < .5 ? -1 : 1) * (40 + rand() * 50), s: b.s, o: .2 + rand() * .2, b: 3 + rand() * 3 };
      }
      last = -1; queue();
    };

    const assembleQ = () => {
      const vh = window.innerHeight, docH = root.scrollHeight;
      const rem = (docH - vh) - window.scrollY;
      const bandTop = cardEl.getBoundingClientRect().top + window.scrollY;
      const R = Math.max(docH - bandTop, vh * .6);
      return rem <= 1 ? 1 : clamp(1 - rem / R);
    };
    const paint = () => {
      raf = 0;
      const q = assembleQ();
      if (q === last || !sc.length) return;
      last = q;
      assembled = q >= 1;
      letters.forEach((l, i) => {
        const t = clamp((q - i * STAG) / span);
        if (t >= 1) { clearLetter(l); return; }
        const k = 1 - ease(t), s = sc[i], kp = Math.max(0, k);
        l.style.translate = `${(s.tx * k).toFixed(1)}px ${(s.ty * k).toFixed(1)}px`;
        l.style.rotate = `${(s.r * k).toFixed(2)}deg`;
        l.style.scale = (1 + (s.s - 1) * k).toFixed(3);
        l.style.opacity = Math.min(1, 1 - (1 - s.o) * kp).toFixed(3);
        l.style.filter = kp > .03 ? `blur(${(s.b * kp).toFixed(1)}px)` : "";
        l.style.setProperty("--sk", Math.min(1, kp * 1.1).toFixed(3)); // palette tint while scattered
      });
    };
    function queue() { if (!raf) raf = requestAnimationFrame(paint); }

    // pointer: only a per-letter --k (0..1) is written; CSS maps it to a small lift and the colour overlay
    let cx: number[] = [], px: number | null = null, praf = 0;
    const measure = () => { cx = letters.map(l => { const r = l.getBoundingClientRect(); return r.left + r.width / 2; }); };
    const paintPointer = () => {
      praf = 0;
      const w = wm.getBoundingClientRect().width / 4.2;
      letters.forEach((l, i) => {
        const k = px === null || !assembled ? 0 : Math.max(0, 1 - Math.abs(px - cx[i]) / w);
        l.style.setProperty("--k", (k * k * (3 - 2 * k)).toFixed(3));
      });
    };
    const queuePointer = () => { if (!praf) praf = requestAnimationFrame(paintPointer); };
    const onMove = (e: PointerEvent) => { if (!assembled) return; if (!cx.length) measure(); px = e.clientX; queuePointer(); };
    const onDown = (e: PointerEvent) => { if (!assembled) return; measure(); px = e.clientX; queuePointer(); };
    const onUp = (e: PointerEvent) => { if (e.pointerType !== "mouse") { px = null; queuePointer(); } };
    const onOut = () => { px = null; queuePointer(); };
    const stale = () => { cx = []; };
    wm.addEventListener("pointermove", onMove); wm.addEventListener("pointerleave", onOut);
    wm.addEventListener("pointerdown", onDown); wm.addEventListener("pointerup", onUp); wm.addEventListener("pointercancel", onOut);

    const onScroll = () => { stale(); queue(); };
    window.addEventListener("scroll", onScroll, { passive: true });
    let rt = 0;
    const relayout = () => { window.clearTimeout(rt); rt = window.setTimeout(() => { stale(); layout(); }, 120); };
    window.addEventListener("resize", relayout);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(relayout) : undefined;
    ro?.observe(cardEl);
    document.fonts?.ready.then(layout);
    layout();
    return () => {
      live = false;
      cancelAnimationFrame(raf); cancelAnimationFrame(praf); window.clearTimeout(rt);
      window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", relayout);
      wm.removeEventListener("pointermove", onMove); wm.removeEventListener("pointerleave", onOut);
      wm.removeEventListener("pointerdown", onDown); wm.removeEventListener("pointerup", onUp); wm.removeEventListener("pointercancel", onOut);
      ro?.disconnect();
      letters.forEach(l => { clearLetter(l); l.style.removeProperty("--k"); });
    };
  }, [card, wordmark, reduce]);
}
