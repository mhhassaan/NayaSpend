import { useLayoutEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "motion/react";
import { Faq } from "../components/landing/Faq";
import { Features } from "../components/landing/Features";
import { Footer } from "../components/landing/Footer";
import { SpecularButton } from "../components/landing/SpecularButton";
import { Hero } from "../components/landing/Hero";
import { HowItWorks } from "../components/landing/HowItWorks";
import { Problem } from "../components/landing/Problem";
import { ScrollPath } from "../components/landing/ScrollPath";
import { Trust } from "../components/landing/Trust";
import { Tour } from "../components/landing/Tour";
import { timeOfDayTheme, useAura } from "../components/landing/hooks";
import { LogoMark } from "../components/landing/primitives";
import { useLenis } from "../components/landing/useLenis";
import { useSignedIn } from "../lib/useSignedIn";
import { THEME_COLOR, setThemeColor } from "../lib/display";
import "./Landing.css";

/** The public page at /welcome: the problem, how NayaSpend answers it, the features, how to start, and the FAQ. */
export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const reduce = !!useReducedMotion();
  const lenis = useLenis(reduce);
  const signedIn = useSignedIn();
  useAura(root, reduce);
  const theme = useMemo(() => timeOfDayTheme(), []);
  useLayoutEffect(() => {
    document.documentElement.classList.add("nayaspend-landing-scroll");
    setThemeColor(THEME_COLOR.public); // the landing is light-only, whatever the OS scheme
    return () => document.documentElement.classList.remove("nayaspend-landing-scroll");
  }, []);
  return <div ref={root} id="top" className="landing js" data-theme={theme} data-reduced-motion={reduce ? "true" : undefined}>
    <div className="aura" aria-hidden="true"><i /><i /><i /></div>
    <header className="hdr"><div className="wrap nav">
      <a className="brand" href="#top" aria-label="NayaSpend home"><span className="brand-mark"><LogoMark size={32} /></span>NayaSpend</a>
      <nav className="nav-r" aria-label="Main navigation">
        <a className="tl" href="#problem">The problem</a><a className="tl" href="#experience">Your month</a><a className="tl" href="#toolkit">The toolkit</a><a className="tl" href="#faq">Questions</a>
        {/* One button: visitors start free; someone already signed in goes straight back in. */}
        <SpecularButton href={signedIn ? "/" : "/login"}>{signedIn ? "Log in" : "Start free"}</SpecularButton>
      </nav>
    </div></header>
    <main><Hero reduce={reduce} /><Problem reduce={reduce} /><Tour reduce={reduce} lenis={lenis} /><Features reduce={reduce} /><Trust /><HowItWorks /><Faq /><Footer reduce={reduce} lenis={lenis} /></main>
    <ScrollPath reduce={reduce} lenis={lenis} />
  </div>;
}
