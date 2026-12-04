import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Logo } from "../components/Logo";
import { API_BASE } from "../api/base";
import { FlutedLiquid } from "../components/FlutedLiquid";
import { SpecularButton } from "../components/landing/SpecularButton";
import { landingArt } from "../components/landing/art";
import "./Login.css";

/*
 * Sign up / log in (draft r2-c, chosen 2026-12-03): one glass card over the original FlutedLiquid canvas.
 * One button serves new and returning people; Google tells the backend which one it is.
 */

const ISSUES = "https://github.com/mhhassaan/NayaSpend/issues";
const tell = (label: string) => <a href={ISSUES} target="_blank" rel="noopener noreferrer">{label}<span className="sr-only"> (opens in a new tab)</span></a>;

type Kind = "session" | "denied" | "wait" | "ours" | "generic";
const KINDS: Record<Kind, { title: string; body: ReactNode }> = {
  session: { title: "You were signed out.", body: "Happens to the best of us. Sign in again and pick up where you left off." },
  denied: { title: "No worries, you said no.", body: "Signing in only tells us who you are. Gmail comes later, read-only, and only if you say so. Ready when you are." },
  wait: { title: "Google is having a moment.", body: "Give it a minute, then try the button again." },
  ours: { title: "That one is on us.", body: <>Our connection to Google needs fixing, so retrying will not help yet. {tell("Tell us")} and we will sort it.</> },
  generic: { title: "That did not go through.", body: <>Google and we missed each other. Try the button once more. Still stuck? {tell("Let us know")}.</> },
};
const CODES: Record<string, Kind> = {
  session_expired: "session", not_authenticated: "session", token_revoked: "session",
  access_denied: "denied", google_unavailable: "wait", network_timeout: "wait", client_misconfigured: "ours",
};
export const loginErrorKind = (code: string | null): Kind | null => (code ? CODES[code] ?? "generic" : null);

const STEPS = [
  { title: "Sign in with Google", text: "That is all we ask today." },
  { title: "Gmail, later", text: "Read-only access." },
  { title: "See your month", text: "Sorted, finally." },
];

// OAuth requires a full page navigation to the backend redirect.
export function Login() {
  const [searchParams] = useSearchParams();
  const kind = loginErrorKind(searchParams.get("error"));
  const coin = landingArt("mascot-coin");
  return (
    <main className="login-page">
      <FlutedLiquid className="login-liquid" />
      <section className="login-card" aria-labelledby="signin-title">
        {coin && <img className="login-coin" src={coin} alt="" width={112} height={112} draggable={false} />}
        <a className="login-brand" href="/welcome" aria-label="NayaSpend home"><Logo variant="lockup" /></a>
        <h1 id="signin-title" className="login-h1">Let us find out where it all <em>went.</em></h1>
        <p className="login-sub">One button, whether you are new or just back. We will not ask for a password.</p>
        <div className="login-act">
          {kind && (
            <div className="login-alert" role="alert" data-kind={kind}>
              <h2>{KINDS[kind].title}</h2>
              <p>{KINDS[kind].body}</p>
            </div>
          )}
          <SpecularButton href={`${API_BASE}/auth/google/login`} size="lg">Continue with Google</SpecularButton>
        </div>
        <ol className="login-steps" aria-label="What happens next">
          {STEPS.map((s) => (
            <li key={s.title}><b>{s.title}</b><span>{s.text}</span></li>
          ))}
        </ol>
        <nav className="login-legal" aria-label="Legal">
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
        </nav>
      </section>
    </main>
  );
}
