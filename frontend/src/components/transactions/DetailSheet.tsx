import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

// Phone: a purchase opens in a bottom sheet with two detents (half and full). A grab handle, drag that tracks the
// finger 1:1, release picks a detent from where the sheet would land (position plus velocity), rubber-band above full,
// swipe down to dismiss. It can be caught mid-flight: a new touch starts from wherever the sheet is right now.

const DRAWER = "cubic-bezier(.32,.72,0,1)";
const DUR = 420;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const rubber = (d: number) => { const c = 180; return (1 - 1 / ((d * 0.55) / c + 1)) * c; };

type Det = "half" | "full";
type Drag = { sy: number; y0: number; s: [number, number][]; moved: number; tap: boolean };

export function DetailSheet({ open, label, swapKey, onClose, children }: { open: boolean; label: string; swapKey: string | number; onClose: () => void; children: ReactNode }) {
  const sheet = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const g = useRef({ H: 0, yHalf: 0, y: 0, det: "half" as Det, isOpen: false, drag: null as Drag | null, hide: 0 });

  const measure = () => {
    const s = sheet.current, st = g.current;
    if (!s) return;
    const top = 10;
    st.H = innerHeight - top;
    st.yHalf = st.H - Math.min(st.H, Math.max(380, innerHeight * 0.56));
    s.style.setProperty("--H", `${st.H}px`);
  };
  const dim = (v: number) => Math.max(0, Math.min(1, (1 - v / (g.current.H || 1)) * 1.15));
  function put(v: number, animate: boolean) {
    const s = sheet.current, sc = scrim.current, st = g.current;
    if (!s || !sc) return;
    st.y = v;
    const red = reduced();
    s.style.transition = animate ? (red ? "opacity 160ms ease" : `transform ${DUR}ms ${DRAWER}`) : "none";
    sc.style.transition = animate ? `opacity ${red ? 160 : 300}ms ease` : "none";
    s.style.transform = red && animate ? `translate3d(0,${v >= st.H ? st.H : v}px,0)` : `translate3d(0,${v}px,0)`;
    s.style.opacity = red ? (v >= st.H ? "0" : "1") : "";
    sc.style.opacity = String(dim(v));
  }
  const nowY = () => {
    const s = sheet.current;
    if (!s || typeof DOMMatrixReadOnly !== "function") return g.current.y;
    return new DOMMatrixReadOnly(getComputedStyle(s).transform).m42;
  };
  function setDet(d: Det) {
    const s = sheet.current, st = g.current;
    st.det = d;
    s?.style.setProperty("--off", d === "half" ? `${st.yHalf}px` : "0px");
    if (s) s.dataset.det = d;
  }
  const settleTo = (d: Det) => { setDet(d); put(d === "half" ? g.current.yHalf : 0, true); };

  /* ---------- open / close ---------- */
  useLayoutEffect(() => {
    const s = sheet.current, sc = scrim.current, st = g.current;
    if (!s || !sc) return;
    window.clearTimeout(st.hide);
    if (open) {
      measure();
      s.style.visibility = "visible"; sc.style.visibility = "visible";
      s.removeAttribute("inert");
      // Already open (React runs this effect twice on mount in development, and the page re-renders): leave it where it is.
      if (!st.isOpen) {
        st.isOpen = true;
        st.det = "half";
        put(st.H, false);
        void s.offsetWidth;
        requestAnimationFrame(() => { if (openRef.current) settleTo("half"); });
      }
      document.documentElement.classList.add("tx-lock");
      const f = window.setTimeout(() => closeBtn.current?.focus({ preventScroll: true }), 120);
      return () => window.clearTimeout(f);
    }
    if (st.isOpen) {
      st.isOpen = false;
      put(st.H, true);
      st.hide = window.setTimeout(() => {
        if (st.isOpen) return;
        s.style.visibility = "hidden"; sc.style.visibility = "hidden"; s.setAttribute("inert", "");
      }, reduced() ? 180 : DUR + 20);
    }
    document.documentElement.classList.remove("tx-lock");
  }, [open]);
  useEffect(() => () => { window.clearTimeout(g.current.hide); document.documentElement.classList.remove("tx-lock"); }, []);
  useEffect(() => { sheet.current?.toggleAttribute("inert", !open); }, [open]);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [swapKey]);
  useEffect(() => {
    const on = () => {
      const st = g.current;
      if (!st.isOpen) return;
      measure(); setDet(st.det); put(st.det === "half" ? st.yHalf : 0, false);
    };
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);

  /* ---------- drag: tracks 1:1, velocity decides ---------- */
  const move = useRef((e: PointerEvent) => {
    const st = g.current, d = st.drag;
    if (!d) return;
    const raw = d.y0 + (e.clientY - d.sy);
    d.moved = Math.max(d.moved, Math.abs(e.clientY - d.sy));
    const v = raw < 0 ? -rubber(-raw) : raw; // 1:1, with resistance above the full detent
    st.y = v;
    if (sheet.current) sheet.current.style.transform = `translate3d(0,${v}px,0)`;
    if (scrim.current) scrim.current.style.opacity = String(dim(Math.max(0, v)));
    d.s.push([performance.now(), v]);
    if (d.s.length > 8) d.s.shift();
  });
  const release = useRef((cancelled: boolean) => {
    const st = g.current, d = st.drag;
    if (!d) return;
    st.drag = null;
    sheet.current?.classList.remove("dragging");
    removeEventListener("pointermove", move.current);
    removeEventListener("pointerup", up.current);
    removeEventListener("pointercancel", cancel.current);
    if (!cancelled && d.moved < 5 && d.tap) { settleTo(st.det === "half" ? "full" : "half"); return; }
    const a = d.s[0], b = d.s[d.s.length - 1], vel = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0; // px per ms
    const proj = st.y + vel * 220; // where it lands if it keeps going
    const pts: [number, Det | "x"][] = [[0, "full"], [st.yHalf, "half"], [st.H, "x"]];
    const best = pts.reduce((m, p) => (Math.abs(p[0] - proj) < Math.abs(m[0] - proj) ? p : m));
    if (best[1] === "x") { put(st.H, true); onCloseRef.current(); } else settleTo(best[1]);
  });
  const up = useRef(() => release.current(false));
  const cancel = useRef(() => release.current(true));
  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button || (e.target as HTMLElement).closest("button:not(.tx-grab)")) return;
    const st = g.current;
    const cy = st.isOpen ? nowY() : st.y;
    put(cy, false); // catch it mid-flight
    st.drag = { sy: e.clientY, y0: cy, s: [[performance.now(), cy]], moved: 0, tap: !!(e.target as HTMLElement).closest(".tx-grab") };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not every environment can capture */ }
    sheet.current?.classList.add("dragging");
    addEventListener("pointermove", move.current);
    addEventListener("pointerup", up.current);
    addEventListener("pointercancel", cancel.current);
  }
  function onGrabKey(e: ReactKeyEvent) {
    const st = g.current;
    if (e.key === "ArrowUp") { e.preventDefault(); settleTo("full"); }
    else if (e.key === "ArrowDown") { e.preventDefault(); if (st.det === "full") settleTo("half"); else onClose(); }
  }

  return (
    <>
      <div ref={scrim} className="tx-sheet-scrim" aria-hidden="true" onClick={onClose} />
      <section ref={sheet} className="tx-sheet" role="dialog" aria-modal="true" aria-label={label} aria-hidden={!open || undefined} data-open={open}>
        <div className="tx-sheet-head" onPointerDown={onPointerDown}>
          <button type="button" className="tx-grab" aria-label="Resize. Press Up or Down." onKeyDown={onGrabKey} />
          <div className="tx-sheet-bar">
            <span className="tx-label">Purchase</span>
            <button ref={closeBtn} type="button" className="tx-x" aria-label="Close details" onClick={onClose}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        <div ref={body} className="tx-sheet-body">
          <div key={swapKey} className="tx-swap">{children}</div>
        </div>
      </section>
    </>
  );
}
