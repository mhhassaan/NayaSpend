import { forwardRef, useCallback, useEffect, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import "./SpecularButton.css";

/*
 * Specular button: a glass-edged button whose rim catches a light that glides toward the pointer.
 * Per button a spring runs on four numbers (angle, sheen x, sheen y, intensity) and writes them as CSS custom
 * properties on that button only. They drive rotate / translate / opacity on two small layers, so nothing lays out
 * or repaints the page. One shared pointermove listener serves every button; its rAF loop runs only while something
 * is moving and stops once everything has settled. Reduced motion attaches nothing: the CSS rest look stays.
 */

type Item = {
  el: HTMLElement; live: boolean; rect: { l: number; t: number; w: number; h: number } | null;
  a: number; va: number; x: number; vx: number; y: number; vy: number; i: number; vi: number;
  ta: number; tx: number; ty: number; ti: number;
  near: boolean; hover: boolean; touch: boolean; focus: boolean; active: boolean;
};

const REST = -35, ZONE = 90, K = 170, C = 22, SUB = 1 / 120;
const items = new Map<HTMLElement, Item>();
let frame = 0, last = 0, io: IntersectionObserver | undefined, attached = false;

const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
const rectOf = (it: Item) => {
  if (!it.rect) { const r = it.el.getBoundingClientRect(); it.rect = { l: r.left, t: r.top, w: r.width, h: r.height }; }
  return it.rect;
};
function aim(it: Item, px: number, py: number, strength: number) {
  const r = rectOf(it), dx = px - (r.l + r.w / 2), dy = py - (r.t + r.h / 2);
  it.ta = Math.atan2(dx, -dy) * 180 / Math.PI;
  it.tx = clamp(dx, r.w / 2); it.ty = clamp(dy, r.h / 2); it.ti = strength;
}
function park(it: Item) {
  const r = rectOf(it);
  if (it.focus && !it.hover && !it.near && !it.touch) { it.ta = 0; it.tx = 0; it.ty = -r.h * .5; it.ti = .85; }
  else { it.ta = REST; it.tx = -r.w * .3; it.ty = -r.h * .45; it.ti = .45; }
}
function kick(it: Item) {
  it.active = true;
  if (!frame && it.live) { last = 0; frame = requestAnimationFrame(tick); }
}
function write(it: Item) {
  const s = it.el.style;
  s.setProperty("--sa", it.a.toFixed(2) + "deg");
  s.setProperty("--sx", it.x.toFixed(1) + "px");
  s.setProperty("--sy", it.y.toFixed(1) + "px");
  s.setProperty("--si", it.i.toFixed(3));
}
const spring = (p: number, v: number, t: number, dt: number): [number, number] => { v += (K * (t - p) - C * v) * dt; return [p + v * dt, v]; };

function tick(now: number) {
  frame = 0;
  const dt = last ? Math.min(.25, (now - last) / 1000) : .016; last = now;
  const steps = Math.max(1, Math.round(dt / SUB));
  let any = false;
  items.forEach(it => {
    if (!it.active || !it.live) return;
    let d = 0;
    for (let n = 0; n < steps; n++) { // fixed 1/120 s sub-steps: stable and frame-rate independent
      d = ((it.ta - it.a + 540) % 360) - 180; // shortest way round
      const sa = spring(0, it.va, d, SUB); it.a += sa[0]; it.va = sa[1];
      const sx = spring(it.x, it.vx, it.tx, SUB); it.x = sx[0]; it.vx = sx[1];
      const sy = spring(it.y, it.vy, it.ty, SUB); it.y = sy[0]; it.vy = sy[1];
      const si = spring(it.i, it.vi, it.ti, SUB); it.i = si[0]; it.vi = si[1];
    }
    write(it);
    const settled = Math.abs(d) < .05 && Math.abs(it.va) < .05 && Math.abs(it.tx - it.x) < .05 && Math.abs(it.vx) < .1 &&
      Math.abs(it.ty - it.y) < .05 && Math.abs(it.vy) < .1 && Math.abs(it.ti - it.i) < .002 && Math.abs(it.vi) < .01;
    if (settled) { it.a = it.ta; it.x = it.tx; it.y = it.ty; it.i = it.ti; it.va = it.vx = it.vy = it.vi = 0; write(it); it.active = false; }
    else any = true;
  });
  if (any) frame = requestAnimationFrame(tick);
}

let moveQueued = 0, lastMove: { x: number; y: number } | null = null;
function onMove(e: PointerEvent) {
  if (e.pointerType === "touch") return;
  lastMove = { x: e.clientX, y: e.clientY };
  if (moveQueued) return; // rAF-throttled: at most one proximity pass per frame
  moveQueued = requestAnimationFrame(() => {
    moveQueued = 0;
    const m = lastMove; if (!m) return;
    items.forEach(it => {
      if (!it.live || it.touch) return;
      const r = rectOf(it);
      const inside = m.x >= r.l && m.x <= r.l + r.w && m.y >= r.t && m.y <= r.t + r.h;
      const zone = m.x >= r.l - ZONE && m.x <= r.l + r.w + ZONE && m.y >= r.t - ZONE && m.y <= r.t + r.h + ZONE;
      if (zone) { it.hover = inside; it.near = !inside; aim(it, m.x, m.y, inside ? 1 : .75); kick(it); }
      else if (it.hover || it.near) { it.hover = it.near = false; park(it); kick(it); }
    });
  });
}
function onLeave() { items.forEach(it => { if (it.hover || it.near) { it.hover = it.near = false; park(it); kick(it); } }); }
const stale = () => items.forEach(it => { it.rect = null; });

function attach() {
  if (attached) return;
  attached = true;
  document.addEventListener("pointermove", onMove, { passive: true });
  document.documentElement.addEventListener("mouseleave", onLeave);
  window.addEventListener("resize", stale);
  window.addEventListener("scroll", stale, { passive: true });
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(entries => entries.forEach(e => {
      const it = items.get(e.target as HTMLElement); if (!it) return;
      it.live = e.isIntersecting; it.el.dataset.live = it.live ? "1" : "0";
      if (it.live) { it.rect = null; if (it.active) kick(it); }
    }), { rootMargin: "80px" });
    items.forEach(it => io?.observe(it.el));
  }
}
function detach() {
  if (!attached) return;
  attached = false;
  document.removeEventListener("pointermove", onMove);
  document.documentElement.removeEventListener("mouseleave", onLeave);
  window.removeEventListener("resize", stale);
  window.removeEventListener("scroll", stale);
  cancelAnimationFrame(frame); cancelAnimationFrame(moveQueued); frame = moveQueued = 0; lastMove = null;
  io?.disconnect(); io = undefined;
}

/** Registers one button with the shared controller; returns its cleanup. */
function register(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const it: Item = { el, live: true, rect: null, a: REST, va: 0, x: -r.width * .3, vx: 0, y: -r.height * .45, vy: 0, i: .45, vi: 0, ta: REST, tx: -r.width * .3, ty: -r.height * .45, ti: .45, near: false, hover: false, touch: false, focus: false, active: false };
  items.set(el, it); write(it);
  attach();
  io?.observe(el);
  const down = (e: PointerEvent) => { if (e.pointerType !== "touch") return; it.rect = null; it.touch = true; aim(it, e.clientX, e.clientY, 1); kick(it); }; // touch follows the finger while pressed
  const move = (e: PointerEvent) => { if (it.touch && e.pointerType === "touch") { aim(it, e.clientX, e.clientY, 1); kick(it); } };
  const end = () => { if (it.touch) { it.touch = false; park(it); kick(it); } };
  const focus = () => { // keyboard focus parks the light on the top edge
    let visible = true; try { visible = el.matches(":focus-visible"); } catch { /* old engines */ }
    if (visible) { it.focus = true; if (!it.hover && !it.near) { park(it); kick(it); } }
  };
  const blur = () => { it.focus = false; park(it); kick(it); };
  el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  el.addEventListener("focus", focus); el.addEventListener("blur", blur);
  return () => {
    el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end);
    el.removeEventListener("focus", focus); el.removeEventListener("blur", blur);
    io?.unobserve(el);
    items.delete(el);
    if (!items.size) detach();
  };
}

type Own = { variant?: "orange" | "quiet"; size?: "md" | "lg"; children: ReactNode };
export type SpecularButtonProps = Own & (
  ({ href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children">) |
  ({ href?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">)
);

/** The landing's call-to-action button: an `<a>` when given an href, otherwise a `<button>`. */
export const SpecularButton = forwardRef<HTMLElement, SpecularButtonProps>(function SpecularButton({ variant = "orange", size = "md", className, children, ...rest }, ref) {
  const reduce = !!useReducedMotion();
  const node = useRef<HTMLElement | null>(null);
  const setRef = useCallback((el: HTMLElement | null) => {
    node.current = el;
    if (typeof ref === "function") ref(el); else if (ref) ref.current = el;
  }, [ref]);
  useEffect(() => {
    const el = node.current;
    if (!el || reduce) return;
    return register(el);
  }, [reduce]);
  const cls = ["sbtn", size === "lg" && "lg", className].filter(Boolean).join(" ");
  const inner = <><i className="s-rim" aria-hidden="true"><b /></i><i className="s-in" aria-hidden="true"><b /></i><span className="s-label">{children}</span></>;
  if ("href" in rest && rest.href !== undefined) {
    const { href, ...a } = rest as AnchorHTMLAttributes<HTMLAnchorElement>;
    return <a {...a} href={href} ref={setRef} className={cls} data-spec={variant}>{inner}</a>;
  }
  const { type = "button", ...b } = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return <button {...b} type={type} ref={setRef} className={cls} data-spec={variant}>{inner}</button>;
});
