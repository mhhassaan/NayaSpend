import { useLayoutEffect, useEffect, useRef, type RefObject } from "react";
import type Lenis from "lenis";
import { clamp, easeOut } from "./hooks";
import { LogoMark } from "./primitives";
import { SpecularButton } from "./SpecularButton";
import { useWordmark } from "./useWordmark";
import "./Footer.css";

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
function useNudge(button: RefObject<HTMLElement>, reduce: boolean) {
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

const WORD = "NayaSpend".split("");
const TINTS = ["#ff5018", "#ffc6d4", "#c4b8ff", "#9048c4"];
const GITHUB = "https://github.com/mhhassaan/NayaSpend";
const NewTab = () => <span className="sr"> (opens in a new tab)</span>;

/** The closing band: sign-in, the NayaSpend wordmark assembling as the page ends, and the links. */
export function Footer({ reduce, lenis }: { reduce: boolean; lenis?: RefObject<Lenis | null> }) {
  const card = useRef<HTMLDivElement>(null);
  const wordmark = useRef<HTMLDivElement>(null);
  const cta = useRef<HTMLElement>(null);
  useGrow(card, reduce);
  useNudge(cta, reduce);
  useWordmark(card, wordmark, reduce);
  const toTop = () => {
    const l = lenis?.current;
    if (l) l.scrollTo(0, { duration: clamp(.45 + window.scrollY * .00018, .45, 1.15), easing: easeOut });
    else window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  };
  return <section className="fin" id="start" aria-labelledby="finale-title">
    <div className="finc" ref={card}>
      <div className="fin-in">
        <div className="fin-brand" data-avoid><LogoMark light /><span>NayaSpend</span></div>
        <h2 id="finale-title" data-avoid>Make sense of<br />your spending.</h2>
        <p data-avoid>Less sorting. More of your month. Read-only Gmail access, and you stay in control.</p>
        <SpecularButton href="/login" size="lg" ref={cta} data-avoid>Sign in with Google</SpecularButton>
      </div>
      <footer className="foot">
        <div className="wmwrap">
          <div className="wordmark" ref={wordmark} role="img" aria-label="NayaSpend">
            {WORD.map((c, i) => <span key={i} className="wl" aria-hidden="true" data-c={c} style={{ "--i": i, "--c": TINTS[i % 4] } as React.CSSProperties}>{c}</span>)}
          </div>
        </div>
        <div className="fbar">
          <nav className="fb-col" data-avoid aria-labelledby="fh-legal"><h3 className="fb-h" id="fh-legal">Legal</h3>
            <ul><li><a className="fl2" href="/terms">Terms of Service</a></li><li><a className="fl2" href="/privacy">Privacy Policy</a></li></ul></nav>
          <nav className="fb-col" data-avoid aria-labelledby="fh-proj"><h3 className="fb-h" id="fh-proj">Project</h3>
            <ul><li><a className="fl2" href={GITHUB} target="_blank" rel="noopener noreferrer">GitHub<NewTab /></a></li><li><a className="fl2" href={`${GITHUB}/issues`} target="_blank" rel="noopener noreferrer">Contact<NewTab /></a></li></ul></nav>
          <button className="fl2 totop" type="button" data-avoid onClick={toTop}>Back to top<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg></button>
        </div>
        <div className="fb-fine" data-avoid>
          <p>NayaSpend is an independent spending companion and is not affiliated with NayaPay. Amounts shown are illustrative.</p>
          <p>&copy; {new Date().getFullYear()} NayaSpend</p>
        </div>
      </footer>
    </div>
  </section>;
}
