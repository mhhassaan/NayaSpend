import type { GmailErrorType } from "../../../backend/src/adapters/gmailClient";
import { OAUTH_MESSAGES, ApiError, errorText } from "../api/errors";
import { API_BASE } from "../api/base";
import { useEffect, useRef, useState } from "react";
import { accountApi } from "../api/account";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useReducedMotion } from "motion/react";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Art, BusyBlock, ErrorBlock } from "../components/draft";
import { CheckIcon, SpinnerIcon, WarningIcon } from "../components/icons";
import type { Transaction } from "../types/transaction";

type CaptureHealthData = {
  runStatus: "success" | "job_did_not_run" | "api_call_failed";
  lastAttemptedRun: string | null;
  lastSuccessfulRun: string | null;
  errorType: GmailErrorType | null;
  errorDetail?: string | null;
};

type BackfillTotals = { processed: number; committed: number; quarantined: number; fetchFailed: number };

function backfillSummary(totals: BackfillTotals): string {
  return `${totals.processed} message${totals.processed === 1 ? "" : "s"} processed, ${totals.committed} added, ${totals.quarantined} need review${totals.fetchFailed > 0 ? `, ${totals.fetchFailed} failed to fetch` : ""}`;
}

// Mirrors the wording the backend's own Watchdog alert uses (watchdog.ts's
// reasonFor) so the page and the alert that led someone here agree on what
// went wrong.
const FAILURE_MESSAGES: Record<GmailErrorType, { headline: string; message: string }> = {
  token_revoked: { headline: "Gmail needs reconnecting", message: "Gmail access has expired or was revoked. Reconnect Gmail to resume capturing." },
  auth_failure: { headline: "Let's reconnect Gmail.", message: "Your Gmail authorization is no longer valid, so email capture is paused. Reconnect Gmail to resume capturing." },
  client_misconfigured: { headline: "Our Google connection needs fixing", message: "NayaSpend's connection to Google is misconfigured on our side. Reconnecting will not fix this — the app owner needs to update the Google credentials." },
  google_unavailable: { headline: "Waiting for Google", message: "Google is not responding. We'll retry automatically; nothing for you to do." },
  network_timeout: { headline: "Waiting for Google", message: "Google is not responding. We'll retry automatically; nothing for you to do." },
  rate_limit: { headline: "Capture is waiting", message: "Gmail asked us to slow down. Retrying automatically." },
  history_expired: { headline: "Catching up on your inbox", message: "We lost our place in your inbox and are catching up from the last backfill." },
  insufficient_permissions: { headline: "Gmail read permission is missing", message: "Gmail read access was not granted. Reconnect Gmail and select the permission to read email." },
  api_not_enabled: { headline: "Our Gmail API needs enabling", message: "The Gmail API is not enabled on our side. The app owner needs to enable it in the Google Cloud project." },
  quota_exceeded: { headline: "Waiting for Gmail's quota to reset", message: "Google's daily Gmail quota has been reached. Capture will retry automatically after the quota resets; nothing for you to do." },
  message_fetch_failed: { headline: "An email could not be read", message: "An email could not be fetched; it may have been deleted. Run a backfill to check again." },
  unknown: { headline: "Capture could not finish", message: "Gmail sync is failing. Run a backfill to try again; contact the app owner if it continues." },
};

function ago(iso: string | null): string {
  if (!iso) return "Not yet";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Not yet";
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function clock(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function dayHeading(iso: string | null): string {
  if (!iso) return "Upcoming";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Upcoming";
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

type Hero = {
  title: string;
  copy: string;
  chip?: { label: string; tone: "ok" | "warn" | "quiet" };
  action: { kind: "check" } | { kind: "connect" } | { kind: "reconnect" } | { kind: "none" };
  art: string;
  step: number | null;
};

// `connectedNow` is true when the account really has a Gmail connection (or the person has
// just come back from connecting it), so the page never mistakes "connected, nothing synced
// yet" for "not connected". `scanning` is true while the first inbox scan is running.
function heroFor(health: CaptureHealthData, connectedNow: boolean, scanning: boolean): Hero {
  if (health.runStatus === "success") {
    return {
      title: "Everything is flowing.",
      copy: "Your NayaPay emails are captured as they arrive. Nothing needs your attention.",
      chip: { label: "Connected", tone: "ok" },
      action: { kind: "check" },
      art: "kept-savings",
      step: null,
    };
  }
  // Right after connecting, the hourly cron has not run yet, so `health` still reads exactly
  // like a fresh, never-connected install. The account's own Gmail status (or the redirect
  // that just happened) says otherwise, and wins.
  if (connectedNow && health.runStatus === "job_did_not_run" && !health.lastAttemptedRun && !health.lastSuccessfulRun) {
    return {
      title: scanning ? "Reading your inbox." : "Waiting for your first email.",
      copy: scanning
        ? "Looking for NayaPay emails and turning them into purchases. Your progress is saved if you leave this page."
        : "Your connection is ready. The first capture will appear here after the next hourly check, or you can scan your inbox now.",
      chip: { label: "Connected — first sync pending", tone: "ok" },
      action: scanning ? { kind: "none" } : { kind: "check" },
      art: "statement-upload",
      step: 1,
    };
  }
  if (health.runStatus === "job_did_not_run" && !health.lastAttemptedRun && !health.lastSuccessfulRun && !health.errorDetail) {
    return {
      title: "Your inbox can do the remembering.",
      copy: "Connect Gmail to capture NayaPay transaction emails.",
      chip: { label: "Gmail not connected yet", tone: "quiet" },
      action: { kind: "connect" },
      art: "statement-upload",
      step: 0,
    };
  }
  const failure = health.runStatus === "job_did_not_run"
    ? { headline: "Capture is overdue", message: "The scheduled capture has not run. The app owner needs to check the scheduled Worker; you can run a backfill now." }
    : FAILURE_MESSAGES[health.errorType ?? "unknown"] ?? FAILURE_MESSAGES.unknown;
  const reconnect = ["auth_failure", "token_revoked", "insufficient_permissions"].includes(health.errorType ?? "");
  return {
    title: failure.headline,
    copy: failure.message,
    chip: { label: reconnect ? "Needs reconnect" : "Capture needs attention", tone: "warn" },
    action: reconnect ? { kind: "reconnect" } : { kind: "check" },
    art: "statement-upload",
    step: null,
  };
}

const STEPS = [
  { title: "Connect", copy: "Sign in with Google and allow read-only access to your email." },
  { title: "Waiting for first email", copy: "The next hourly check looks for NayaPay emails." },
  { title: "Captured", copy: "Each email becomes a purchase in Transactions." },
];

const FACTS = [
  { title: "Read-only", copy: "NayaSpend cannot send, change or delete email." },
  { title: "Only NayaPay emails", copy: "It looks for transaction emails and nothing else." },
  { title: "Yours to undo", copy: "Disconnect any time. What was captured stays in your account." },
];

// What we actually know: the last capture, the last check, and that checks run
// on the hour. No invented event history, so the draft's seven-day bar is left out.
function Timeline({ health, backfill }: { health: CaptureHealthData; backfill: BackfillTotals | null }) {
  const nextCheck = new Date();
  nextCheck.setMinutes(0, 0, 0);
  nextCheck.setHours(nextCheck.getHours() + 1);
  const events: { day: string; title: string; value: string; detail: string }[] = [
    { day: dayHeading(health.lastSuccessfulRun), title: "Last email captured", value: ago(health.lastSuccessfulRun), detail: clock(health.lastSuccessfulRun) },
    { day: dayHeading(health.lastAttemptedRun), title: health.runStatus === "success" ? "Last check" : "Last check (did not finish)", value: ago(health.lastAttemptedRun), detail: clock(health.lastAttemptedRun) },
    { day: "Upcoming", title: "Next check", value: "Within the hour", detail: `Checks run on the hour, next around ${nextCheck.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` },
    ...(backfill ? [{ day: "Today", title: "Inbox scan", value: backfillSummary(backfill), detail: "This visit" }] : []),
  ];
  const days = [...new Set(events.map((e) => e.day))];
  return (
    <section aria-label="Recent activity">
      <h2>Recent captures and checks</h2>
      <p className="caption">Checks run every hour. Captured emails become purchases in Transactions.</p>
      {days.map((day) => (
        <section key={day} className="timeline-day">
          <h3>{day}</h3>
          {events.filter((e) => e.day === day).map((e) => (
            <article key={e.title} className="event">
              <small>{e.title}</small>
              <strong>{e.value}</strong>
              {e.detail && <p>{e.detail}</p>}
            </article>
          ))}
        </section>
      ))}
    </section>
  );
}

export function CaptureHealth() {
  const reduceMotion = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();
  const [backfillResult, setBackfillResult] = useState<BackfillTotals | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  // The OAuth callback redirects here with ?connected=1. That flag only starts the welcome
  // (banner plus an automatic first scan); it is read once and removed from the address, and
  // dismissing the banner never changes what the page believes about the connection.
  const connectedParam = searchParams.get("connected") === "1";
  const [welcome, setWelcome] = useState(connectedParam);
  const autoStarted = useRef(false);
  const errorReason = searchParams.get("error");

  const accountQuery = useQuery({ queryKey: ["account"], queryFn: accountApi.get });
  const gmailConnected = accountQuery.data?.gmail.status === "connected";

  const healthQuery = useQuery({
    queryKey: ["capture-health"],
    queryFn: async () => {
      const res = await apiClient.capture.health.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as CaptureHealthData;
    },
  });

  // Held-back emails show up as purchases that need a look; reuse the same list the
  // Transactions page reads rather than a second endpoint.
  const transactionsQuery = useQuery({
    queryKey: ["transactions"],
    queryFn: async () => {
      const res = await apiClient.transactions.$get({ query: {} });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Transaction[];
    },
  });
  const waiting = (transactionsQuery.data ?? []).filter((t) => t.reviewStatus === "pending_review" && t.source === "gmail_email").length;

  const backfillMutation = useMutation({
    mutationFn: async () => {
      let totals: BackfillTotals = { processed: 0, committed: 0, quarantined: 0, fetchFailed: 0 };
      setBackfillResult(totals);
      setDetailsOpen(true);
      let nextPageToken: string | null;
      const seenPageTokens = new Set<string>();
      do {
        // The backend persists the checkpoint; each POST resumes from it.
        const res = await apiClient.capture.backfill.$post();
        if (!res.ok) throw await ApiError.fromResponse(res);
        const chunk = (await res.json()) as BackfillTotals & { nextPageToken: string | null; failure?: { code: string; message: string } };
        if (chunk.failure) { void healthQuery.refetch(); throw new ApiError(chunk.failure.code, chunk.failure.message, 200); }
        // Gmail list failures can return the unchanged checkpoint with HTTP 200.
        if (chunk.nextPageToken !== null) {
          if (seenPageTokens.has(chunk.nextPageToken)) throw new ApiError("backfill_stalled", "The inbox scan could not move to the next page. Wait a minute and run backfill again.");
          seenPageTokens.add(chunk.nextPageToken);
        }
        totals = {
          processed: totals.processed + chunk.processed,
          committed: totals.committed + chunk.committed,
          quarantined: totals.quarantined + chunk.quarantined,
          fetchFailed: totals.fetchFailed + chunk.fetchFailed,
        };
        setBackfillResult(totals);
        nextPageToken = chunk.nextPageToken;
      } while (nextPageToken !== null);
      return totals;
    },
    onSuccess: (data) => {
      void healthQuery.refetch();
      showSuccess(`Backfill complete: ${backfillSummary(data)}`);
    },
    onError: (err) => showError(errorText(err)),
  });

  const checkMutation = useMutation({
    mutationFn: async () => {
      const result = await healthQuery.refetch();
      if (result.isError) throw result.error;
    },
    onSuccess: () => showSuccess("Checked just now. This page shows the latest status."),
    onError: (err) => showError(errorText(err)),
  });

  useEffect(() => {
    if (healthQuery.isError) showError(errorText(healthQuery.error));
  }, [healthQuery.isError, healthQuery.error]);

  // Just connected: start reading the inbox straight away instead of waiting for the hourly check.
  useEffect(() => {
    if (!connectedParam || autoStarted.current) return;
    autoStarted.current = true;
    setWelcome(true);
    const next = new URLSearchParams(searchParams);
    next.delete("connected");
    setSearchParams(next, { replace: true });
    backfillMutation.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedParam]);

  function dismissError() {
    const next = new URLSearchParams(searchParams);
    next.delete("error");
    setSearchParams(next, { replace: true });
  }

  const header = (
    <header className="page-header">
      <div>
        <h1>Capture Health</h1>
        <p>A clear view of your NayaPay email connection.</p>
      </div>
      <div className="header-actions" />
    </header>
  );

  if (healthQuery.isPending) {
    return (
      <div className="dp dpA">
        {header}
        <BusyBlock testId="capture-health-skeleton" title={"Checking your connection…"} copy="This usually takes a moment." />
      </div>
    );
  }

  if (healthQuery.isError) {
    return (
      <div className="dp dpA">
        {header}
        <ErrorBlock title={"We couldn’t load Gmail connection status."} message={errorText(healthQuery.error)} onRetry={() => healthQuery.refetch()} />
      </div>
    );
  }

  const health = healthQuery.data!;
  const hero = heroFor(health, welcome || gmailConnected, backfillMutation.isPending);
  const hasHistory = !!(health.lastAttemptedRun || health.lastSuccessfulRun);
  const neverConnected = hero.step === 0;

  return (
    <div className="dp dpA cap">
      {header}

      {welcome && (
        <div className="notice">
          <div className="row">
            <p>
              <strong>Gmail connected</strong>
              <br />
              {backfillMutation.isPending ? "Reading your inbox for NayaPay emails now." : backfillMutation.isError ? "The inbox scan stopped. You can run it again from Details." : "Your inbox has been read."}
            </p>
            <button type="button" onClick={() => setWelcome(false)}>Dismiss</button>
          </div>
        </div>
      )}

      {errorReason && (
        <div className="notice" role="alert">
          <div className="row">
            <p><strong>{OAUTH_MESSAGES[errorReason] ?? "Gmail could not be connected. Try again; contact the app owner if it continues."}</strong></p>
            <button type="button" onClick={dismissError}>Dismiss</button>
          </div>
        </div>
      )}

      <section className="status-hero" role={health.runStatus === "success" || hero.step !== null ? undefined : "alert"}>
        <div>
          {hero.chip && <span className={`chip ${hero.chip.tone}`}>{hero.chip.label}</span>}
          <h2>{hero.title}</h2>
          <p>{hero.copy}</p>
          {hero.action.kind === "connect" && (
            <>
              <button type="button" className="primary" onClick={() => { window.location.href = `${API_BASE}/auth/gmail/connect`; }}>Connect Gmail</button>
              <p className="caption">Takes about a minute. You can disconnect any time.</p>
            </>
          )}
          {hero.action.kind === "reconnect" && (
            <a className="btn primary" href={`${API_BASE}/auth/gmail/reconnect`}>Reconnect</a>
          )}
          {hero.action.kind === "check" && (
            <button type="button" className="primary" disabled={checkMutation.isPending} onClick={() => checkMutation.mutate()}>
              {checkMutation.isPending ? "Checking…" : "Check now"}
            </button>
          )}
          {hero.action.kind === "reconnect" && <p className="caption">Transactions already added remain in your account.</p>}
          {backfillMutation.isPending && backfillResult && (
            <p className="caption" aria-live="polite">
              <SpinnerIcon aria-hidden="true" width={14} height={14} className={reduceMotion ? "" : "animate-spin"} />{" "}
              {backfillResult.processed} emails read · {backfillResult.committed} added so far
            </p>
          )}
        </div>
        <Art name={hero.art} />
      </section>

      {hero.step !== null && (
        <ol className="how" aria-label="Connection progress">
          {STEPS.map((s, i) => (
            <li key={s.title} className={i < hero.step! ? "done" : i === hero.step ? "current" : ""} aria-current={i === hero.step ? "step" : undefined}>
              <b className="n" aria-hidden="true">{i < hero.step! ? "✓" : i + 1}</b>
              <h3>{s.title}</h3>
              <p>{s.copy}</p>
            </li>
          ))}
        </ol>
      )}

      {health.errorDetail && health.runStatus !== "success" && (
        <details className="capture-details">
          <summary>Technical details</summary>
          <p>{health.errorDetail}</p>
        </details>
      )}
      {backfillMutation.isError && <p role="alert" className="form-error">{errorText(backfillMutation.error, "Run backfill again to resume from the last saved page.")}</p>}

      {neverConnected && (
        <section aria-label="What you are agreeing to">
          <h2>Only the emails you choose to connect.</h2>
          <p>Gmail access is read-only, with your explicit consent, to find and parse transaction emails. NayaSpend cannot send, change or delete email.</p>
          <div className="facts">
            {FACTS.map((f) => (
              <div key={f.title}><strong>{f.title}</strong><p>{f.copy}</p></div>
            ))}
          </div>
        </section>
      )}

      {!neverConnected && <div className="two-col">
        <section>
          {hasHistory && <Timeline health={health} backfill={backfillResult} />}
          <p className="notice">Gmail access is read-only, with your explicit consent, to find and parse transaction emails. NayaSpend cannot send, change or delete email.</p>
        </section>

        <aside className="context" aria-label="Review and details">
          {(
            <>
              <h2>{waiting > 0 ? `${waiting} email${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} a look` : "Nothing waiting for review"}</h2>
              <p>
                {waiting > 0
                  ? "These emails were captured but could not become purchases yet. They are excluded from captured spending."
                  : "Every captured email has a place. Your review queue is clear."}
              </p>
              {waiting > 0 && <Link className="btn" to="/transactions">Look at them in Transactions</Link>}
              <details className="capture-details" open={detailsOpen}>
                <summary onClick={(event) => { event.preventDefault(); setDetailsOpen((v) => !v); }}>Details</summary>
                <div>
                  <dl>
                    <div><dt>Last attempted check</dt><dd>{clock(health.lastAttemptedRun) || "Not yet"}</dd></div>
                    <div><dt>Last successful capture</dt><dd>{clock(health.lastSuccessfulRun) || "Not yet"}</dd></div>
                    <div><dt>Polling</dt><dd>{health.runStatus === "success" ? "Healthy" : "Check pending"}</dd></div>
                  </dl>

                  {backfillResult && (
                    <section role="status" aria-label="Backfill progress" className="notice">
                      <div className="row progress-head">
                        {backfillMutation.isPending
                          ? <SpinnerIcon data-testid="pending-icon" aria-hidden="true" className={reduceMotion ? "" : "animate-spin"} />
                          : backfillMutation.isError
                            ? <WarningIcon data-testid="error-icon" aria-hidden="true" />
                            : <CheckIcon data-testid="success-icon" aria-hidden="true" />}
                        <h3>{backfillMutation.isPending ? "Scanning your inbox..." : backfillMutation.isError ? "Backfill stopped" : "Backfill complete"}</h3>
                      </div>
                      <div className="meter" role="progressbar" aria-label="Inbox scan" aria-valuetext={backfillMutation.isPending ? "Scan in progress" : "Scan finished"}>
                        <i style={{ transform: `scaleX(${backfillMutation.isPending ? 0.4 : 1})` }} />
                      </div>
                      <div className="mini-row">
                        <div className="mini-tile"><small>Scanned</small><b>{backfillResult.processed}</b></div>
                        <div className="mini-tile"><small>Added</small><b>{backfillResult.committed}</b></div>
                        <div className="mini-tile"><small>Needs review</small><b>{backfillResult.quarantined}</b></div>
                        {backfillResult.fetchFailed > 0 && <div className="mini-tile"><small>Failed to fetch</small><b>{backfillResult.fetchFailed}</b></div>}
                      </div>
                    </section>
                  )}

                  {!backfillMutation.isPending && (
                    <div className="tools">
                      <button type="button" onClick={() => backfillMutation.mutate()}>Run backfill now</button>
                    </div>
                  )}

                  <details>
                    <summary>Why a check might pause</summary>
                    <p>Gmail may limit requests, a network connection may time out, or its saved email history may expire and need a full resync. An unknown failure asks you to try again. Expired authorization needs a reconnect.</p>
                  </details>
                </div>
              </details>
            </>
          )}
        </aside>
      </div>}
    </div>
  );
}
