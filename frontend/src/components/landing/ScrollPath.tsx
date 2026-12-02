import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type Lenis from "lenis";
import { landingArt } from "./art";
import { clamp, easeOut } from "./hooks";
import "./ScrollPath.css";

/** The page's sections in order, by their real ids. The path, its ticks and its section tags follow this list. */
const SECTIONS = [
  { id: "hero", name: "Top" },
  { id: "problem", name: "By the 25th" },
  { id: "experience", name: "Your month" },
  { id: "toolkit", name: "Small things" },
  { id: "security", name: "Your inbox" },
  { id: "how", name: "Three steps" },
  { id: "faq", name: "Questions" },
  { id: "start", name: "Sign up" },
] as const;

type Icon = "mark" | "wallet" | "cafe" | "lock" | "count" | "thumb";
type Reaction = { kind: "confused" | "cheer" | "cheer2" | "lock" | "count" | "curious" | "thumb"; text: string; icon: Icon };

/** What the runner does, and says, in each section (same index as SECTIONS). Null = just walking. */
const REACTIONS: (Reaction | null)[] = [
  null,
  { kind: "confused", text: "Where did it all go?", icon: "mark" },
  { kind: "cheer", text: "Sorted for you!", icon: "wallet" },
  { kind: "cheer2", text: "Small wins add up.", icon: "cafe" },
  { kind: "lock", text: "Read-only. Always.", icon: "lock" },
  { kind: "count", text: "of 3", icon: "count" },
  { kind: "curious", text: "Ask away.", icon: "mark" },
  { kind: "thumb", text: "You're set.", icon: "thumb" },
];
const HOW = SECTIONS.findIndex(s => s.id === "how");
const SHOW_AFTER = 80;

const THUMB = <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 10h4v11H2zM8 10l4-8c1.7 0 3 1.3 3 3v4h5.3c1.2 0 2 1.1 1.8 2.2l-1.4 8A2 2 0 0 1 18.7 21H8z" /></svg>;

function BubbleIcon({ icon, count }: { icon: Icon; count: number }) {
  if (icon === "mark") return <b className="np-bq">?</b>;
  if (icon === "count") return <b className="np-cn">{count}</b>;
  if (icon === "thumb") return THUMB;
  return <img src={landingArt(icon === "wallet" ? "ic-wallet" : icon === "cafe" ? "ic-cafe" : "ic-lock")} alt="" width={22} height={22} />;
}

/** A damped spring that keeps its velocity when the target moves, so a new scroll never snaps it. */
class Spring {
  x = 0; t = 0; v = 0;
  constructor(private k: number, private c: number) {}
  step(dt: number, still: boolean) {
    if (still) { this.x = this.t; this.v = 0; return false; }
    const n = Math.max(1, Math.ceil(dt / .008)), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (-this.k * (this.x - this.t) - this.c * this.v) * h; this.x += this.v * h; }
    if (Math.abs(this.x - this.t) < .0008 && Math.abs(this.v) < .01) { this.x = this.t; this.v = 0; return false; }
    return true;
  }
}

const finePointer = () => typeof window.matchMedia === "function" && window.matchMedia("(hover:hover) and (pointer:fine)").matches;

/**
 * A slim progress path under the sticky header. The runner walks left to right as the page scrolls, leans into fast
 * scrolling and reacts to the section it is in. Tap the path to glide to a section, drag it to scrub, use the keys to move.
 */
export function ScrollPath({ reduce, lenis }: { reduce: boolean; lenis: RefObject<Lenis | null> }) {
  const lane = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLElement>(null);
  const ticks = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLElement>(null);
  const walker = useRef<HTMLDivElement>(null);
  const flip = useRef<HTMLDivElement>(null);
  const lean = useRef<HTMLDivElement>(null);
  const bubbleEl = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState(0);
  const [bubbleOn, setBubbleOn] = useState(false);
  const [count, setCount] = useState(1);
  const api = useRef<{ jump: (y: number) => void; glide: (y: number) => void; place: () => void; at: (clientX: number) => number; key: (e: React.KeyboardEvent) => void; hover: (e: React.PointerEvent) => void; leave: () => void; toY: (p: number) => number; sectionY: (clientX: number) => number; drag: (on: boolean) => void }>();
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;
  const reaction = REACTIONS[section];

  useEffect(() => {
    const root = lane.current, fillEl = fill.current, tickBox = ticks.current, ghostEl = ghost.current, walkerEl = walker.current, flipEl = flip.current, leanEl = lean.current, bubble = bubbleEl.current, tagEl = tag.current;
    if (!root || !fillEl || !tickBox || !ghostEl || !walkerEl || !flipEl || !leanEl || !bubble || !tagEl) return;
    const tickEls = [...tickBox.children] as HTMLElement[];
    let tops: number[] = [], heights: number[] = [], max = 1, vh = window.innerHeight, vw = document.documentElement.clientWidth;
    let L = 40, R = 800, ww = 28, off = 70;
    const sectionP = (i: number) => i <= 0 || tops[i] === undefined ? 0 : clamp((tops[i] - off) / max);
    const sectionAt = (p: number) => { let k = 0; for (let i = 0; i < SECTIONS.length; i++) if (sectionP(i) <= p + 1e-6) k = i; return k; };

    const measure = () => {
      const sy = window.scrollY;
      tops = SECTIONS.map(s => { const el = document.getElementById(s.id); return el ? el.getBoundingClientRect().top + sy : 0; });
      heights = SECTIONS.map((s, i) => { const el = document.getElementById(s.id); return el ? el.getBoundingClientRect().height : (heights[i] ?? 0); });
      max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      vh = window.innerHeight; vw = document.documentElement.clientWidth;
      off = root.offsetHeight; // sections land below the path (the header scrolls away)
      L = parseFloat(getComputedStyle(root).getPropertyValue("--pad")) || 40;
      R = vw - L;
      ww = walkerEl.offsetWidth || 28;
      tickEls.forEach((el, i) => { el.style.left = `${(sectionP(i + 1) * 100).toFixed(2)}%`; });
      wake();
    };

    const x = new Spring(260, 30), tilt = new Spring(160, 18);
    let raf = 0, lastT = 0, lastY = window.scrollY, v = 0, walking = false, facing = 1, lastTick = -1, lastPct = -1, lastIdx = -1, lastCount = 0;
    let hideTimer = 0, pending = false, hoverIdx = -1;

    // Phones keep the runner's own reaction and no bubble (it would sit on the section heading). Elsewhere a bubble is
    // skipped while the section's heading is up under the path, where the bubble hangs.
    const phone = () => typeof window.matchMedia === "function" && window.matchMedia("(max-width:768px)").matches;
    const coversHeading = () => {
      const el = document.getElementById(SECTIONS[lastIdx]?.id ?? "");
      const top = el ? el.getBoundingClientRect().top : 9999;
      return top > off - 40 && top < off + 110;
    };
    const showBubble = (ms: number) => { if (phone() || coversHeading()) return; setBubbleOn(true); window.clearTimeout(hideTimer); hideTimer = window.setTimeout(() => setBubbleOn(false), ms); };
    const place = () => {
      const bw = bubble.offsetWidth || 160, cx = L + x.x * (R - L), bx = clamp(cx - bw / 2, 8, vw - bw - 8);
      bubble.style.setProperty("--bx", `${bx.toFixed(1)}px`);
      bubble.style.setProperty("--ax", `${(cx - bx).toFixed(1)}px`);
    };

    const tick = (t: number) => {
      raf = 0;
      const real = Math.max(.001, (t - lastT) / 1000), dt = Math.min(real, .05);
      lastT = t;
      const y = window.scrollY, inst = (y - lastY) / real;
      lastY = y;
      v += (inst - v) * (1 - Math.exp(-dt / .08));
      if (inst === 0 && Math.abs(v) < 8) v = 0;
      const speed = Math.abs(v), still = reduceRef.current;
      const p = clamp(y / max);
      const shown = y > SHOW_AFTER;
      root.classList.toggle("show", shown);
      let busy = v !== 0;
      x.t = p;
      if (x.step(dt, still)) busy = true;
      tilt.t = clamp(v / 1400, -1, 1) * 8;
      if (tilt.step(dt, still)) busy = true;
      const cx = L + x.x * (R - L);
      walkerEl.style.transform = `translate3d(${(cx - ww / 2).toFixed(2)}px,0,0)`;
      fillEl.style.transform = `scaleX(${clamp(x.x).toFixed(4)})`;
      leanEl.style.transform = still ? "" : `rotate(${tilt.x.toFixed(2)}deg)`;
      const moving = speed > 25;
      if (moving !== walking) { walking = moving; root.classList.toggle("walk", moving && !still); }
      if (moving && speed > 10) { const dir = v > 0 ? 1 : -1; if (dir !== facing) { facing = dir; flipEl.style.transform = `scaleX(${facing})`; } }
      if (bubble.classList.contains("on")) place();
      let on = 0;
      for (let i = 0; i < tickEls.length; i++) if (sectionP(i + 1) <= p + 1e-6) on = i + 1;
      if (on !== lastTick) { tickEls.forEach((el, j) => el.classList.toggle("on", j < on)); lastTick = on; }
      // which section the viewport is in: it counts once its top is past 60% of the way down, so the reaction lands as it arrives
      const ref = y + off + vh * .6;
      let idx = 0;
      for (let i = 0; i < tops.length; i++) if (tops[i] <= ref) idx = i;
      if (max - y < 4) idx = tops.length - 1; // the very end of the page is the last section even when it is short
      const pc = Math.round(p * 100);
      if (pc !== lastPct) {
        lastPct = pc;
        root.setAttribute("aria-valuenow", String(pc));
        root.setAttribute("aria-valuetext", `${pc}%, ${SECTIONS[idx].name}`);
      }
      if (idx !== lastIdx) {
        lastIdx = idx; lastCount = 0;
        setSection(idx); setCount(1);
        pending = !!REACTIONS[idx];
        if (!pending) setBubbleOn(false);
      }
      // a bubble waits until the page slows down, so flying past sections doesn't flash a bubble per section
      if (pending && shown && speed < 1100) { pending = false; place(); showBubble(4200); }
      if (idx === HOW && heights[idx]) {
        const c = Math.min(3, Math.floor(clamp((ref - tops[idx]) / heights[idx]) * 3) + 1);
        if (c !== lastCount) { lastCount = c; setCount(c); if (shown && !pending) showBubble(2600); }
      }
      if (busy || (pending && shown)) raf = requestAnimationFrame(tick);
    };
    function wake() { if (!raf) { lastT = performance.now() - 16; raf = requestAnimationFrame(tick); } }

    const maxY = () => max;
    const jump = (y: number) => {
      const to = clamp(y, 0, maxY());
      if (lenis.current) lenis.current.scrollTo(to, { immediate: true }); else window.scrollTo({ top: to });
      wake();
    };
    const glide = (y: number) => {
      const to = clamp(y, 0, maxY());
      if (reduceRef.current) { jump(to); return; }
      const dur = clamp(.45 + Math.abs(to - window.scrollY) * .00018, .45, 1.15);
      if (lenis.current) lenis.current.scrollTo(to, { duration: dur, easing: easeOut }); else window.scrollTo({ top: to, behavior: "smooth" });
      wake();
    };
    const at = (clientX: number) => clamp((clientX - L) / Math.max(1, R - L));
    const key = (e: React.KeyboardEvent) => {
      const y = window.scrollY, h = vh;
      const keys: Record<string, number> = { ArrowRight: y + 80, ArrowDown: y + 80, ArrowLeft: y - 80, ArrowUp: y - 80, PageDown: y + h * .9, PageUp: y - h * .9, Home: 0, End: maxY() };
      if (e.key in keys) { e.preventDefault(); jump(keys[e.key]); }
    };
    const hover = (e: React.PointerEvent) => {
      if (!finePointer() || e.pointerType === "touch") return;
      const p = at(e.clientX), i = sectionAt(p), cx = L + p * (R - L);
      root.classList.add("hov");
      ghostEl.style.transform = `translate3d(${cx.toFixed(1)}px,0,0)`;
      if (i !== hoverIdx) { hoverIdx = i; tagEl.textContent = `${i + 1} · ${SECTIONS[i].name}`; }
      const tw = tagEl.offsetWidth;
      tagEl.style.transform = `translate3d(${clamp(cx - tw / 2, 8, vw - tw - 8).toFixed(1)}px,0,0)`;
      // hovering the runner brings its bubble back
      if (!bubble.classList.contains("on") && REACTIONS[lastIdx] && Math.abs(e.clientX - (L + x.x * (R - L))) < 22) { place(); showBubble(4200); }
    };
    const leave = () => { root.classList.remove("hov"); hoverIdx = -1; };
    api.current = {
      jump, glide, place, at, key, hover, leave,
      toY: p => p * max,
      sectionY: clientX => sectionP(sectionAt(at(clientX))) * max,
      drag: on => root.classList.toggle("drag", on),
    };

    let queued = false;
    const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; measure(); }); };
    measure();
    root.setAttribute("aria-valuenow", String(Math.round(clamp(window.scrollY / max) * 100)));
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", queue);
    window.addEventListener("load", queue);
    document.fonts?.ready.then(queue);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(queue) : undefined;
    ro?.observe(document.body);
    return () => {
      cancelAnimationFrame(raf); window.clearTimeout(hideTimer);
      window.removeEventListener("scroll", wake); window.removeEventListener("resize", queue); window.removeEventListener("load", queue);
      ro?.disconnect();
    };
  }, [lenis]);

  // a new bubble or count changes its width: keep it centred on the runner
  useLayoutEffect(() => { api.current?.place(); }, [section, count, bubbleOn]);

  const press = useRef<{ id: number; x0: number; moved: boolean } | null>(null);
  const setDrag = (on: boolean) => api.current?.drag(on);
  const end = (e: React.PointerEvent) => {
    const state = press.current;
    if (!state || e.pointerId !== state.id) return;
    press.current = null; setDrag(false);
    if (!state.moved && e.type === "pointerup") api.current?.glide(api.current.sectionY(state.x0));
  };

  return <div ref={lane} className="nlane" data-rm={reduce ? "" : undefined} data-react={reaction?.kind} role="scrollbar" aria-label="Page progress" aria-controls="top" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} tabIndex={0}
    onPointerDown={e => {
      if (press.current) return;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
      press.current = { id: e.pointerId, x0: e.clientX, moved: false };
    }}
    onPointerMove={e => {
      api.current?.hover(e);
      const state = press.current;
      if (!state || e.pointerId !== state.id || !api.current) return;
      if (!state.moved && Math.abs(e.clientX - state.x0) > 5) { state.moved = true; setDrag(true); }
      if (state.moved) api.current.jump(api.current.toY(api.current.at(e.clientX)));
    }}
    onPointerUp={end} onPointerCancel={end} onPointerLeave={() => api.current?.leave()}
    onKeyDown={e => api.current?.key(e)}>
    <div className="np-line" aria-hidden="true"><b ref={fill} className="np-fill" /></div>
    <div ref={ticks} className="np-ticks" aria-hidden="true">{SECTIONS.slice(1).map(s => <i key={s.id} />)}</div>
    <i ref={ghost} className="np-ghost" aria-hidden="true" />
    <div ref={walker} className="np-walker" aria-hidden="true"><div className="np-sq"><div ref={lean} className="np-lean"><div ref={flip} className="np-flip">
      <img className="rf1" src={landingArt("mascot-runner-1")} alt="" width={142} height={200} />
      <img className="rf2" src={landingArt("mascot-runner-2")} alt="" width={142} height={200} />
    </div></div>
      <span className="np-q">?</span>
      <span className="np-badge np-lock"><img src={landingArt("ic-lock")} alt="" width={22} height={22} /></span>
      <span className="np-badge np-thumb">{THUMB}</span>
    </div></div>
    <div ref={bubbleEl} className={bubbleOn && reaction ? "np-bubble on" : "np-bubble"} aria-hidden="true">
      {reaction && <><BubbleIcon icon={reaction.icon} count={count} /><span>{reaction.icon === "count" ? "of 3" : reaction.text}</span></>}
    </div>
    <div ref={tag} className="np-tag" aria-hidden="true" />
  </div>;
}
