import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { API_BASE } from "../api/base";
import { ApiError, errorText } from "../api/errors";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { PageTransition } from "./PageTransition";
import { Logo } from "./Logo";
import { AccountMenu } from "./AccountMenu";
import { showError } from "./ToastProvider";
import { applyDisplay, clearDisplay, useDisplay } from "../lib/display";
import { PanelIcon, PlusIcon } from "./icons";
import { MobileNav } from "./nav/MobileNav";
import { BillCard, CaptureCard, NavRow } from "./nav/NavParts";
import { billSoon, NAV_GROUPS } from "./nav/model";
import { NavStatusProvider, useNavStatus } from "./nav/useNavStatus";
import { initialOf, useSessionUser } from "../lib/session";

const RAIL_QUERY = "(min-width: 900px) and (hover: hover) and (pointer: fine)";
/** True while the sidebar is actually the auto-retracting rail (the preference only applies on wide, hover-capable screens). */
function useRailActive(pref: string) {
  const [wide, setWide] = useState(() => typeof window.matchMedia === "function" && !!window.matchMedia(RAIL_QUERY)?.matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const q = window.matchMedia(RAIL_QUERY);
    if (!q) return;
    const on = () => setWide(q.matches);
    on();
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, []);
  return pref === "rail" && wide;
}

/** Short windows: cards fall back to their one-line rows first, then rows tighten, then the nav scrolls. */
function useSidebarFit(aside: React.RefObject<HTMLElement>, deps: unknown[]) {
  useLayoutEffect(() => {
    const side = aside.current;
    const nav = side?.querySelector("nav");
    if (!side || !nav || typeof ResizeObserver === "undefined") return;
    const over = () => nav.scrollHeight > nav.clientHeight + 1;
    const fit = () => {
      side.dataset.fit = "";
      if (!over()) return;
      side.dataset.fit = "slim";
      if (over()) side.dataset.fit = "slim tight";
    };
    fit();
    let raf = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); });
    ro.observe(side);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function Sidebar({ onSignOut, signOutError }: { onSignOut: () => void; signOutError: string | null }) {
  const s = useNavStatus();
  const display = useDisplay();
  const asideRef = useRef<HTMLElement>(null);
  const rail = useRailActive(display.sidebar);
  const billDot = billSoon(s.bill);
  const pinned = display.sidebar === "pinned";
  useSidebarFit(asideRef, [s.bill?.vendor, s.capture?.key, s.capture?.title, rail, signOutError]);
  return (
    <aside className="app-sidebar" aria-label="Sidebar" ref={asideRef}>
      <div className="side-top">
        <NavLink to="/" className="brand-link" aria-label="NayaSpend home">
          <Logo variant="mark" className="h-8 w-8 shrink-0" />
          <span className="brand-label ml-2.5 font-display text-[20px] font-bold tracking-[-0.028em] text-blackberry">NayaSpend</span>
        </NavLink>
        <button type="button" className="side-toggle" aria-label={pinned ? "Collapse sidebar" : "Keep sidebar open"} title={pinned ? "Collapse sidebar" : "Keep sidebar open"} onClick={() => display.setSidebar(pinned ? "rail" : "pinned")}>
          <PanelIcon />
        </button>
      </div>
      <Link to="/log-transaction" className="side-add" aria-label="Add transaction" title="Add transaction">
        <PlusIcon width={20} height={20} strokeWidth={2.4} />
        <span className="nav-label">Add</span>
      </Link>
      <nav aria-label="Application" className="side-nav">
        {NAV_GROUPS.map((g) => (
          <div key={g.id} role="group" aria-labelledby={`nav-h-${g.id}`} className="nav-group">
            <p className="nav-head" id={`nav-h-${g.id}`}><span className="nav-head-text">{g.heading}</span></p>
            {g.items.map((item) => <NavRow key={item.id} item={item} s={s} billDot={billDot} variant="side" />)}
          </div>
        ))}
      </nav>
      <div className="side-foot acct-wrap-outer">
        {(s.bill || s.capture) && (
          <div className="side-cards">
            {s.bill && <BillCard bill={s.bill} />}
            {s.capture && <CaptureCard row={s.capture} slim={rail} />}
          </div>
        )}
        {signOutError && <p role="alert" className="px-3 text-sm text-danger">{signOutError}</p>}
        <AccountMenu onSignOut={onSignOut} />
      </div>
    </aside>
  );
}

// Shared layout: a desktop sidebar (auto-retracting icon rail by default, or
// pinned open -- see lib/display.ts and styles/app-theme.css), a mobile app
// bar with bottom tabs, and the signed-in colour mode. The mode/sidebar
// attributes are set on <html> only while this shell is mounted, so the
// landing and login pages keep their own look.
export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const display = useDisplay();
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const apply = () => applyDisplay(root, { mode: display.mode, sidebar: display.sidebar }, !!query?.matches);
    apply();
    query?.addEventListener?.("change", apply);
    return () => {
      query?.removeEventListener?.("change", apply);
      clearDisplay(root);
    };
  }, [display.mode, display.sidebar]);

  async function signOut() {
    setSignOutError(null);
    try {
      const response = await fetch(`${API_BASE}/auth/google/logout`, { method: "POST", credentials: "include" });
      if (!response.ok && response.status !== 401) throw await ApiError.fromResponse(response);
    } catch (err) {
      const message = errorText(err, "Try signing out again.");
      setSignOutError(message);
      showError(message);
      return;
    }
    navigate("/login");
  }

  const user = useSessionUser();
  return (
    <NavStatusProvider>
    <div className="flex min-h-screen flex-col md:flex-row">
      <div className="app-sidebar-slot md:sticky md:top-0 md:h-screen">
        <Sidebar onSignOut={signOut} signOutError={signOutError} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="mtop md:hidden">
          <Logo variant="lockup" className="text-[18px]" />
          <span className="mtop-r">
            <Link to="/log-transaction" className="mtop-btn" aria-label="Add transaction"><PlusIcon width={22} height={22} strokeWidth={2.2} /></Link>
            <Link to="/account" className="mtop-btn" aria-label="Account"><span className="avatar" aria-hidden="true">{initialOf(user?.displayName)}</span></Link>
          </span>
        </header>

        <main className="flex-1 p-4 pb-24 md:pb-4">
          <PageTransition key={location.pathname}>{children}</PageTransition>
        </main>

        <MobileNav onSignOut={signOut} />
      </div>
    </div>
    </NavStatusProvider>
  );
}
