import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useReducedMotion } from "motion/react";
import { SpecularButton } from "./landing/SpecularButton";
import { LogoMark } from "./landing/primitives";
import { THEME_COLOR, setThemeColor } from "../lib/display";
import { useLenis } from "./landing/useLenis";
import { useSignedIn } from "../lib/useSignedIn";
import "./LegalDocument.css";

interface LegalSection {
  id: string;
  title: string;
  content: ReactNode;
}

const GITHUB = "https://github.com/mhhassaan/NayaSpend";
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
const num = (i: number) => String(i + 1).padStart(2, "0");
const NewTab = () => <span className="sr"> (opens in a new tab)</span>;

/** Marks the section being read in the contents list. */
function useActiveSection(ids: string[]) {
  const key = ids.join(",");
  const [active, setActive] = useState<string>(ids[0]);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const seen = new Set<string>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) { if (e.isIntersecting) seen.add(e.target.id); else seen.delete(e.target.id); }
      const first = key.split(",").find((id) => seen.has(id));
      if (first) setActive(first);
    }, { rootMargin: "-15% 0px -70% 0px" });
    key.split(",").forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    // the last sections can never reach the band at the page end: the bottom of the page means the last one
    const end = () => { if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 140) setActive(key.split(",").pop()!); };
    window.addEventListener("scroll", end, { passive: true });
    return () => { io.disconnect(); window.removeEventListener("scroll", end); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return active;
}

export function LegalDocument({ title, lead, sections, updated }: {
  title: "Terms of Service" | "Privacy Policy";
  lead: string;
  /** ISO date (YYYY-MM-DD) the text last changed. */
  updated: string;
  sections: LegalSection[];
}) {
  const terms = title === "Terms of Service";
  const ids = sections.map((s) => s.id);
  const active = useActiveSection(ids);
  const list = useRef<HTMLOListElement>(null);
  const reduce = !!useReducedMotion();
  // Same smooth wheel scrolling as the landing. Sections carry scroll-margin-top (24px, 84px under the phone contents row), which Lenis honours.
  const lenis = useLenis(reduce, 0);
  const signedIn = useSignedIn();
  // Contents links glide to their section (Lenis), landing below the sticky contents row on phones.
  const glide = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!lenis.current || !target || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    lenis.current.scrollTo(target);
    history.replaceState(history.state, "", `#${id}`);
  };
  const { pathname, hash } = useLocation();
  // Switching between Terms and Privacy starts the new page at the top, not where the last one was.
  useLayoutEffect(() => {
    if (hash) return;
    if (lenis.current) lenis.current.scrollTo(0, { immediate: true, force: true });
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname, hash, lenis]);
  useLayoutEffect(() => {
    document.documentElement.classList.add("legal-html");
    setThemeColor(THEME_COLOR.public); // light-only, whatever the OS scheme
    return () => document.documentElement.classList.remove("legal-html");
  }, []);
  // on phones the contents row scrolls sideways: keep the current pill in view
  useEffect(() => {
    const ol = list.current;
    const a = ol?.querySelector<HTMLElement>('a[aria-current="true"]');
    if (!ol || !a || ol.scrollWidth <= ol.clientWidth) return;
    ol.scrollTo({ left: a.offsetLeft - ol.clientWidth / 2 + a.offsetWidth / 2, behavior: "auto" });
  }, [active]);
  return (
    <div className="legal-page">
      <div className="aura" aria-hidden="true"><i /><i /><i /></div>
      <a href="#content" className="skip">Skip to content</a>
      <header className="hdr"><div className="wrap nav">
        <Link className="brand" to="/welcome" aria-label="NayaSpend home"><span className="brand-mark"><LogoMark size={32} /></span>NayaSpend</Link>
        <nav className="nav-r" aria-label="Main navigation">
          <NavLink className="tl" to="/terms">Terms</NavLink>
          <NavLink className="tl" to="/privacy">Privacy</NavLink>
          <SpecularButton href={signedIn ? "/" : "/login"}>{signedIn ? "Log in" : "Start free"}</SpecularButton>
        </nav>
      </div></header>
      <main id="content" tabIndex={-1}>
        <div className="wrap">
          <div className="lg-head">
            <h1>{title}</h1>
            <p className="lg-lead">{lead}</p>
            <p className="lg-date">Updated <time dateTime={updated}>{longDate(updated)}</time></p>
          </div>
          <div className="lg-grid">
            <aside className="lg-toc">
              <nav aria-label="On this page">
                <strong className="lg-toc-h">On this page</strong>
                <ol ref={list}>
                  {sections.map((s, i) => <li key={s.id}>
                    <a href={`#${s.id}`} onClick={(e) => glide(e, s.id)} aria-current={active === s.id ? "true" : undefined}><span className="num" aria-hidden="true">{num(i)}</span>{s.title}</a>
                  </li>)}
                </ol>
              </nav>
            </aside>
            <div className="lg-doc">
              {sections.map((s, i) => <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="lg-sec">
                <h2 id={`${s.id}-title`}><span className="num" aria-hidden="true">{num(i)}</span>{s.title}</h2>
                <div className="lg-body">{s.content}</div>
              </section>)}
              <p className="lg-cross">{terms ? "Want to understand the data side too? " : "Looking for the terms of using the companion? "}<Link to={terms ? "/privacy" : "/terms"}>Read the {terms ? "Privacy Policy" : "Terms of Service"}</Link>.</p>
            </div>
          </div>
        </div>
      </main>
      <footer className="lg-foot">
        <div className="wrap">
          <div className="lg-fbrand">
            <Link className="brand" to="/welcome" aria-label="NayaSpend welcome page"><LogoMark light size={32} />NayaSpend</Link>
            <p>{terms ? "An independent personal project, built by one person for their own spending." : "A personal spending companion. For the rules of use, read the Terms of Service."}</p>
          </div>
          <nav className="lg-fcol" aria-labelledby="lf-legal"><h3 id="lf-legal">Legal</h3>
            <ul><li><Link className="fl" to="/terms">Terms of Service</Link></li><li><Link className="fl" to="/privacy">Privacy Policy</Link></li></ul></nav>
          <nav className="lg-fcol" aria-labelledby="lf-proj"><h3 id="lf-proj">Project</h3>
            <ul><li><a className="fl" href={GITHUB} target="_blank" rel="noopener noreferrer">GitHub<NewTab /></a></li><li><a className="fl" href={`${GITHUB}/issues`} target="_blank" rel="noopener noreferrer">Contact<NewTab /></a></li></ul></nav>
          <button className="fl" type="button" onClick={() => (lenis.current ? lenis.current.scrollTo(0) : window.scrollTo({ top: 0 }))}>Back to top<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg></button>
        </div>
        <div className="lg-fine"><div className="wrap"><p>NayaSpend is independent and is not affiliated with NayaPay.</p><p>&copy; {new Date().getFullYear()} NayaSpend</p></div></div>
      </footer>
    </div>
  );
}
