import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { API_BASE } from "../api/base";
import { ApiError, errorText } from "../api/errors";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { PageTransition } from "./PageTransition";
import { Logo } from "./Logo";
import { AccountMenu } from "./AccountMenu";
import { showError } from "./ToastProvider";
import { applyDisplay, clearDisplay, useDisplay } from "../lib/display";
import {
  BillsIcon,
  BudgetsIcon,
  CaptureHealthIcon,
  DashboardIcon,
  DedupIcon,
  MoreIcon,
  SignOutIcon,
  SubscriptionsIcon,
  TransactionsIcon,
  UserIcon,
} from "./icons";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: DashboardIcon },
  { to: "/transactions", label: "Transactions", icon: TransactionsIcon },
  { to: "/dedup-review", label: "Dedup Review", icon: DedupIcon },
  { to: "/budgets", label: "Budgets", icon: BudgetsIcon },
  { to: "/bills", label: "Bills", icon: BillsIcon },
  { to: "/subscriptions", label: "Subscriptions", icon: SubscriptionsIcon },
  { to: "/capture-health", label: "Capture Health", icon: CaptureHealthIcon },
] as const;

const MOBILE_MORE = ["/dedup-review", "/capture-health"];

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

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <div className="app-sidebar-slot md:sticky md:top-0 md:h-screen">
        <aside className="app-sidebar" aria-label="Sidebar">
          <NavLink to="/" className="brand-link" aria-label="NayaSpend home">
            <Logo variant="mark" className="h-8 w-8 shrink-0" />
            <span className="brand-label ml-2.5 font-display text-[20px] font-bold tracking-[-0.028em] text-blackberry">NayaSpend</span>
          </NavLink>
          <nav aria-label="Application" className="grid gap-1">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === "/"} className="nav-link" title={label}>
                <Icon />
                <span className="nav-label">{label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="acct-wrap-outer mt-auto grid gap-1">
            {signOutError && <p role="alert" className="px-3 text-sm text-danger">{signOutError}</p>}
            <AccountMenu onSignOut={signOut} />
            <button type="button" className="nav-link" title="Sign out" onClick={signOut}>
              <SignOutIcon />
              <span className="nav-label">Sign out</span>
            </button>
          </div>
        </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-bg-surface px-4 py-3 md:hidden">
          <Logo variant="lockup" className="text-[18px]" />
          <button type="button" onClick={signOut} className="min-h-11 px-2 font-body text-[13px] font-medium text-text-secondary">
            Sign out
          </button>
        </header>

        <main className="flex-1 p-4 pb-24 md:pb-4">
          <PageTransition key={location.pathname}>{children}</PageTransition>
        </main>

        <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 items-center border-t border-border bg-bg-surface py-2 pb-[calc(8px+env(safe-area-inset-bottom,0px))] md:hidden">
          {NAV_ITEMS.filter((item) => !MOBILE_MORE.includes(item.to)).map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              aria-label={label}
              end={to === "/"}
              className={({ isActive }) => `flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 text-[12px] ${isActive ? "text-accent" : "text-text-secondary"}`}
            >
              <Icon />
              {label === "Dashboard" ? "Home" : label === "Transactions" ? "Activity" : label === "Subscriptions" ? "Subs" : label}
            </NavLink>
          ))}
          <details className="relative">
            <summary className="flex min-h-11 cursor-pointer list-none flex-col items-center justify-center gap-1 text-[12px] text-text-secondary">
              <MoreIcon />
              More
            </summary>
            <div className="absolute bottom-full right-0 mb-3 w-52 rounded-xl border border-border bg-bg-surface p-2 shadow-[var(--shadow-md)]">
              {NAV_ITEMS.filter((item) => MOBILE_MORE.includes(item.to)).map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-[15px] text-text-primary"
                  onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}
                >
                  <Icon />
                  {label}
                </NavLink>
              ))}
              <NavLink
                to="/account"
                className="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-[15px] text-text-primary"
                onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}
              >
                <UserIcon />
                Account
              </NavLink>
            </div>
          </details>
        </nav>
      </div>
    </div>
  );
}
