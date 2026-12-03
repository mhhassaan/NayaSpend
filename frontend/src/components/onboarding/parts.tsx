import { useEffect, useRef, useState, type ReactNode } from "react";
import { rupees } from "../dashboard/greetingText";
import { landingArt } from "../landing/art";

// Small pieces the setup screens and the dashboard share.

/** A media query that follows the device, false where matchMedia does not exist (tests). */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && !!matchMedia(query)?.matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    if (!media) return;
    const on = () => setMatches(media.matches);
    on();
    media.addEventListener?.("change", on);
    return () => media.removeEventListener?.("change", on);
  }, [query]);
  return matches;
}

export const useReducedMotion = () => {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  // No matchMedia (tests, very old browsers): no tweening either.
  return reduced || typeof matchMedia !== "function";
};

/** A number that glides to its new value (ease-out cubic, about half a second). With reduced motion it just changes. */
export function Count({ to, money = false }: { to: number; money?: boolean }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    if (reduced || from.current === to) { from.current = to; setShown(to); return; }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 520);
      const v = start + (to - start) * (1 - Math.pow(1 - k, 3));
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, reduced]);
  const n = Math.round(shown) || 0; // never "-0"
  return <>{money ? rupees(n) : n.toLocaleString("en")}</>;
}

/** The progress ring: how many steps are done, drawn as an arc around the count. */
export function Ring({ done, total }: { done: number; total: number }) {
  return (
    <span className="ob-ring" style={{ "--p": total ? Math.round((done / total) * 100) : 0 } as React.CSSProperties} role="img" aria-label={`${done} of ${total} done`}>
      <i aria-hidden="true">{done}/{total}</i>
    </span>
  );
}

export const CheckMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);

export function Art({ name, className = "" }: { name: string; className?: string }) {
  const src = landingArt(name);
  return src ? <img className={className} src={src} alt="" draggable={false} /> : null;
}

/** The three promises, shown before Google's own screen. The copy is final: the joke stays out of the permission itself. */
export function TrustPanel(): ReactNode {
  return (
    <>
      <ul className="ob-trust">
        <li><Art name="ic-lock" /><span><b>Read-only</b><span>We can look. We can't send, edit or delete a single email.</span></span></li>
        <li><Art name="ic-inbox" /><span><b>NayaPay emails only</b><span>Everything else in your inbox stays unopened, as far as we're concerned.</span></span></li>
        <li><Art name="ic-wallet" /><span><b>Yours to end</b><span>Disconnect or delete all your data from Account, any time. No form, no guilt.</span></span></li>
      </ul>
      <details className="ob-det">
        <summary>What will Google show me?</summary>
        <p>One screen from Google asking to "view your email messages and settings". That's Google's wording for read-only. We only ever open NayaPay receipts; you can check that in our <a href="/privacy">privacy policy</a>.</p>
      </details>
    </>
  );
}
