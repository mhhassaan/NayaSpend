import { useLayoutEffect, useEffect, useRef } from "react";
import { clamp } from "./hooks";
import { LogoMark } from "./primitives";

/** The closing card grows to the full width of the screen as it scrolls into view, whatever the screen size or zoom. */
function useGrow(card: React.RefObject<HTMLDivElement>, reduce: boolean) {
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    if (reduce) { el.style.setProperty("--p", "1"); return; }
    const grow = () => {
      const r = el.getBoundingClientRect();
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      // fully grown once the whole card is on screen (or the page ends), even when the window is taller than the card
      const p = atBottom ? 1 : clamp((window.innerHeight - r.top) / Math.min(window.innerHeight * .7, r.height));
      el.style.setProperty("--p", p.toFixed(3));
    };
    grow();
    window.addEventListener("scroll", grow, { passive: true });
    window.addEventListener("resize", grow);
    return () => { window.removeEventListener("scroll", grow); window.removeEventListener("resize", grow); };
  }, [card, reduce]);
}

/** A gentle nudge on the sign-in button while it is on screen, until the visitor touches it. */
function useNudge(button: React.RefObject<HTMLAnchorElement>, reduce: boolean) {
  useEffect(() => {
    const el = button.current;
    if (!el || reduce || !el.animate || typeof IntersectionObserver === "undefined") return;
    let first = 0, loop = 0, stopped = false, anim: Animation | undefined;
    const nudge = () => {
      if (document.hidden || stopped) return;
      anim?.cancel();
      anim = el.animate([{ transform: "scale(1)" }, { transform: "scale(1.05)" }, { transform: "scale(1)" }], { duration: 560, easing: "cubic-bezier(.23,1,.32,1)" });
    };
    const stop = () => { window.clearTimeout(first); window.clearInterval(loop); anim?.cancel(); };
    const touched = () => { stopped = true; stop(); };
    (["pointerenter", "focus", "pointerdown"] as const).forEach(type => el.addEventListener(type, touched));
    const io = new IntersectionObserver(([entry]) => { stop(); if (entry.isIntersecting && !stopped) { first = window.setTimeout(nudge, 2500); loop = window.setInterval(nudge, 6000); } }, { threshold: .7 });
    io.observe(el);
    return () => { io.disconnect(); stop(); (["pointerenter", "focus", "pointerdown"] as const).forEach(type => el.removeEventListener(type, touched)); };
  }, [button, reduce]);
}

export function Footer({ reduce }: { reduce: boolean }) {
  const card = useRef<HTMLDivElement>(null);
  const cta = useRef<HTMLAnchorElement>(null);
  useGrow(card, reduce);
  useNudge(cta, reduce);
  return <section className="fin" id="start" aria-labelledby="finale-title">
    <div className="finc" ref={card}>
      <div className="fin-in">
        <div className="fin-brand"><LogoMark light /><span>NayaSpend</span></div>
        <div className="fin-wm" aria-hidden="true">NayaSpend</div>
        <h2 id="finale-title">Make sense of<br />your spending.</h2>
        <p>Less sorting. More of your month. Read-only Gmail access, and you stay in control.</p>
        <a className="btn" href="/login" ref={cta}>Sign in with Google</a>
      </div>
      <footer>
        <span>NayaSpend. Independent spending companion. Not affiliated with NayaPay. Amounts shown are illustrative.</span>
        <div className="fl"><a href="/terms">Terms of Service</a><a href="/privacy">Privacy Policy</a><a href="#top">Back to top</a></div>
      </footer>
    </div>
  </section>;
}
