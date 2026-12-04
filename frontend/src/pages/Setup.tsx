import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { accountApi } from "../api/account";
import { Logo } from "../components/Logo";
import { firstName } from "../components/dashboard/greetingText";
import { Art, TrustPanel } from "../components/onboarding/parts";
import { trackFor } from "../components/onboarding/model";
import { useOnboardingState, usePatchOnboarding } from "../components/onboarding/useOnboarding";
import { applyDisplay, clearDisplay, useDisplay } from "../lib/display";
import { useSessionUser } from "../lib/session";
import "../components/dashboard/month-dashboard.css";
import "../components/onboarding/onboarding.css";

// First-run setup, from draft O1 "Calm steps" (chosen 2026-12-03): a few full-screen steps, one thing on each, the runner
// on a progress track. Welcome, then the trust panel BEFORE Google's own screen. Reading the inbox happens on the real
// dashboard (it fills in live), not here. Every step can be left, and the saved step lets another device resume.
// The way back from Google lands here too: /setup?gmail=declined is the kind "no problem" with the three ways forward.

type View = "welcome" | "trust" | "other" | "declined";

const ART: Record<View, string> = { welcome: "mascot-runner-2", trust: "privacy-lock", other: "statement-upload", declined: "empty-month" };

function Track({ k }: { k: number }) {
  return (
    <div className="ob-trk" style={{ "--k": k } as React.CSSProperties} role="img" aria-label="Setup progress">
      <i className="ob-fill" />
      {[0, 0.5, 1].map((at) => <i key={at} className={`ob-dt${k >= at ? " is-on" : ""}`} style={{ "--at": at } as React.CSSProperties} />)}
      <Art name="mascot-runner-1" className="ob-run" />
    </div>
  );
}

function Option({ to, art, title, body, onGo }: { to: string; art: string; title: string; body: string; onGo: () => void }) {
  return (
    <Link className="ob-opt" to={to} onClick={onGo}>
      <Art name={art} className="ob-opt-art" />
      <span><b>{title}</b><span>{body}</span></span>
    </Link>
  );
}

export function Setup() {
  const user = useSessionUser();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const display = useDisplay();
  const { state } = useOnboardingState();
  const patch = usePatchOnboarding();
  const declined = params.get("gmail") === "declined";
  const wantsTrust = params.get("step") === "trust";

  // The setup lives outside the app shell, so it sets the colour mode itself, the way the shell does.
  useEffect(() => {
    const root = document.documentElement;
    const query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const apply = () => applyDisplay(root, { mode: display.mode, sidebar: display.sidebar }, !!query?.matches);
    apply();
    query?.addEventListener?.("change", apply);
    return () => { query?.removeEventListener?.("change", apply); clearDisplay(root); };
  }, [display.mode, display.sidebar]);

  // Which step to show: the link says (declined / trust), otherwise the saved step. Chosen once, then the buttons move it.
  const [view, setView] = useState<View | null>(declined ? "declined" : wantsTrust ? "trust" : null);
  useEffect(() => {
    if (view !== null || state === undefined) return;
    setView(state?.step === "trust" ? "trust" : "welcome");
  }, [view, state]);

  // Already past the first screens and no link asked for one: nothing to do here, go to the dashboard.
  if (!declined && !wantsTrust && view === null && state && (state.step === "reading" || state.step === "app")) return <Navigate to="/" replace />;
  if (view === null) return <div className="nd ob-setup" aria-busy="true" />;

  const name = firstName(user?.displayName);
  const goApp = (to: string) => { patch({ step: "app" }); navigate(to); };
  const toGoogle = () => { window.location.href = accountApi.connectUrl(false); };
  const show = (next: View) => { setView(next); if (next === "trust" || next === "welcome") patch({ step: next }); };

  let body: ReactNode;
  if (view === "welcome") {
    body = (
      <>
        <Art name="mascot-runner-2" className="ob-mini" />
        <h1>{name ? `Hi ${name}. Let's sort your month.` : "Hi. Let's sort your month."}</h1>
        <p className="ob-lead">Two minutes, tops. Most of that is us reading, not you typing.</p>
        <div className="ob-cta">
          <button type="button" className="ob-btn is-primary" onClick={() => show("trust")}>Let's go</button>
          <button type="button" className="ob-lnk" onClick={() => goApp("/")}>I'll look around first</button>
        </div>
      </>
    );
  } else if (view === "trust") {
    body = (
      <>
        <h1>Let NayaSpend read your NayaPay emails.</h1>
        <p className="ob-lead">Before Google asks, here's exactly what you're agreeing to.</p>
        <TrustPanel />
        <div className="ob-cta">
          <button type="button" className="ob-btn is-primary" onClick={toGoogle}>Continue to Google</button>
          <button type="button" className="ob-lnk" onClick={() => setView("other")}>No Gmail? Other ways in</button>
        </div>
      </>
    );
  } else {
    const kind = view === "declined";
    body = (
      <>
        <h1 className={kind ? "is-long" : undefined}>{kind ? "No problem — NayaSpend can't read anything until you say yes." : "No Gmail, no problem."}</h1>
        <p className="ob-lead">{kind ? "Nothing was connected and nothing was read. Pick a way forward, or come back to Gmail whenever you like." : "Pick whatever's easiest. Gmail can always join later."}</p>
        <div className="ob-opts">
          {kind && (
            <button type="button" className="ob-opt" onClick={() => setView("trust")}>
              <Art name="gmail-capture" className="ob-opt-art" />
              <span><b>Try connecting again</b><span>Same read-only deal. Takes a few seconds.</span></span>
            </button>
          )}
          <Option to="/statement-upload" art="statement-upload" title="Upload a statement" body="A NayaPay CSV. Every row lands in one go." onGo={() => patch({ step: "app" })} />
          <Option to="/log-transaction" art="kept-savings" title="Log purchases by hand" body="Typed it, spent it, remembered it." onGo={() => patch({ step: "app" })} />
        </div>
        <div className="ob-cta">
          {!kind && <button type="button" className="ob-lnk" onClick={() => setView("trust")}>Back to Gmail</button>}
          <button type="button" className="ob-lnk" onClick={() => goApp("/")}>Just show me around</button>
        </div>
      </>
    );
  }

  return (
    <div className="nd ob-setup">
      <header className="ob-topbar">
        <Logo variant="lockup" className="text-[18px]" />
        <Track k={trackFor(view)} />
      </header>
      <main className="ob-stage">
        <section className="ob-slide" key={view} aria-live="polite">{body}</section>
        <div className="ob-side" aria-hidden="true"><div className={`ob-arch${view === "welcome" ? "" : " is-flat"}`}><Art name={ART[view]} /></div></div>
      </main>
    </div>
  );
}
