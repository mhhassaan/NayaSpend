import type { GmailErrorType } from "../../../backend/src/adapters/gmailClient";
import { OAUTH_MESSAGES } from "../api/errors";
import { ApiError, errorText } from "../api/errors";
import { CaptureHealthEmptyIllustration } from "../components/illustrations";
import { API_BASE } from "../api/base";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../api/client";
import { Button, Card, EmptyState, Pill, StatDisplay, showError, showSuccess } from "../components";

import { CheckIcon, SpinnerIcon, WarningIcon } from "../components/icons";
import { artSrc } from "../components/dashboard/model";
import { useReducedMotion } from "motion/react";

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
  client_misconfigured: { headline: "Our Google connection needs fixing", message: "NayaSpend's connection to Google is misconfigured on our side. Reconnecting will not fix this \u2014 the app owner needs to update the Google credentials." },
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

function StatusSection({ health, justConnected }: { health: CaptureHealthData; justConnected: boolean }) {
  if (health.runStatus === "success") {
    return (
      <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_150px]">
        <div className="flex flex-col items-start gap-3">
          <Pill tone="success">Connected</Pill>
          <h2 className="font-display text-[clamp(22px,2.2vw,32px)] font-semibold leading-tight text-text-primary">Everything is flowing.</h2>
          <p className="font-body text-[15px] text-text-secondary">Your NayaPay emails are captured as they arrive. Nothing needs your attention.</p>
        </div>
        <img src={artSrc("kept-savings")} alt="" draggable={false} className="hidden h-auto w-full max-w-[150px] justify-self-center sm:block" />
      </div>
    );
  }

  // The OAuth callback (authGmail.ts) redirects here with ?connected=1 the
  // instant the token exchange succeeds -- before the hourly cron has had
  // a chance to run a first sync, so `health` still reads exactly like a
  // fresh, never-connected install. Trust the just-happened redirect over
  // that stale server snapshot instead of showing "not connected yet" and
  // "Gmail connected" in the same breath.
  if (justConnected && health.runStatus === "job_did_not_run") {
    return <Pill tone="success">Connected — first sync pending</Pill>;
  }

  if (health.runStatus === "job_did_not_run" && !health.lastAttemptedRun && !health.lastSuccessfulRun && !health.errorDetail) {
    return (
      <EmptyState icon={<CaptureHealthEmptyIllustration />}
        message="Gmail not connected yet."
        actionLabel="Connect Gmail"
        onAction={() => {
          window.location.href = `${API_BASE}/auth/gmail/connect`;
        }}
      />
    );
  }

  const failure = health.runStatus === "job_did_not_run" ? { headline: "Capture is overdue", message: "The scheduled capture has not run. The app owner needs to check the scheduled Worker; you can run a backfill now." } : FAILURE_MESSAGES[health.errorType ?? "unknown"] ?? FAILURE_MESSAGES.unknown;
  const reconnect = ["auth_failure", "token_revoked", "insufficient_permissions"].includes(health.errorType ?? "");
  return <div role="alert" className="grid items-center gap-4 rounded-lg border border-border p-5 sm:grid-cols-[minmax(0,1fr)_130px]">
    <div className="flex flex-col items-start gap-3">
      <Pill tone="warning">{reconnect ? "Needs reconnect" : "Capture needs attention"}</Pill>
      <h2 className="font-display text-lg font-semibold">{failure.headline}</h2>
      <p className="font-body text-sm">{failure.message}</p>
      {reconnect && <a className="inline-flex min-h-[44px] items-center rounded-md bg-accent px-4 font-body text-[14px] font-semibold text-[var(--color-on-accent,#1e141e)]" href={`${API_BASE}/auth/gmail/reconnect`}>Reconnect</a>}
      {reconnect && <p className="text-sm text-text-secondary">Transactions already added remain in your account.</p>}
    </div>
    <img src={artSrc("statement-upload")} alt="" draggable={false} className="hidden h-auto w-full max-w-[130px] justify-self-center sm:block" />
  </div>;
}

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

// What we actually know: the last capture, the last check, and that checks run
// on the hour. No invented event history.
function ActivityTimeline({ health, backfill }: { health: CaptureHealthData; backfill: BackfillTotals | null }) {
  const nextCheck = new Date();
  nextCheck.setMinutes(0, 0, 0);
  nextCheck.setHours(nextCheck.getHours() + 1);
  const items = [
    { label: "Last email captured", value: ago(health.lastSuccessfulRun), at: clock(health.lastSuccessfulRun), tone: "ok" as const },
    { label: "Last check", value: ago(health.lastAttemptedRun), at: clock(health.lastAttemptedRun), tone: health.runStatus === "success" ? ("ok" as const) : ("warn" as const) },
    { label: "Next check", value: "Within the hour", at: `Checks run on the hour, next around ${nextCheck.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`, tone: "idle" as const },
    ...(backfill ? [{ label: "Inbox scan", value: backfillSummary(backfill), at: "This visit", tone: "ok" as const }] : []),
  ];
  const dot = { ok: "bg-[#c4b8ff]", warn: "bg-[#ffc6d4]", idle: "border border-current bg-transparent" } as const;
  return (
    <section aria-label="Recent activity" className="flex flex-col gap-1">
      <h2 className="font-display text-[16px] font-semibold text-text-primary">When things last ran</h2>
      <ol className="mt-2 flex flex-col">
        {items.map((item, i) => (
          <li key={item.label} className="relative flex gap-4 pb-5 last:pb-0">
            {i < items.length - 1 && <span aria-hidden="true" className="absolute left-[5px] top-4 h-full w-px bg-border" />}
            <span aria-hidden="true" className={`relative mt-1.5 h-3 w-3 shrink-0 rounded-full text-text-secondary ${dot[item.tone]}`} />
            <div className="min-w-0">
              <p className="font-body text-[13px] text-text-secondary">{item.label}</p>
              <p className="font-body text-[15px] font-semibold text-text-primary">{item.value}</p>
              {item.at && <p className="font-body text-[12px] text-text-secondary">{item.at}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CaptureHealth() {
  const reduceMotion = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();
  const [backfillResult, setBackfillResult] = useState<BackfillTotals | null>(null);

  const connected = searchParams.get("connected") === "1";
  const errorReason = searchParams.get("error");

  const healthQuery = useQuery({
    queryKey: ["capture-health"],
    queryFn: async () => {
      const res = await apiClient.capture.health.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as CaptureHealthData;
    },
  });

  const backfillMutation = useMutation({
    mutationFn: async () => {
      let totals: BackfillTotals = { processed: 0, committed: 0, quarantined: 0, fetchFailed: 0 };
      setBackfillResult(totals);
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

  useEffect(() => {
    if (healthQuery.isError) showError(errorText(healthQuery.error));
  }, [healthQuery.isError, healthQuery.error]);

  function dismissRedirectParams() {
    const next = new URLSearchParams(searchParams);
    next.delete("connected");
    next.delete("error");
    setSearchParams(next);
  }

  if (healthQuery.isPending) {
    return (
      <div data-testid="capture-health-skeleton" className="flex flex-col gap-3">
        <div className="h-16 animate-pulse rounded-xl bg-mid-grey" />
      </div>
    );
  }

  if (healthQuery.isError) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="font-body text-[18px] text-text-secondary">{errorText(healthQuery.error)}</p>
        <button
          type="button"
          className="rounded-md bg-accent px-6 py-3 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
          onClick={() => healthQuery.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }

  const health = healthQuery.data!;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-body text-[20px] font-semibold">Capture health</h1>

      {connected && (
        <Card>
          <div className="flex items-center justify-between">
            <p className="font-body text-[15px] font-semibold text-success">Gmail connected</p>
            <button type="button" onClick={dismissRedirectParams} className="font-body text-[13px] text-text-secondary">
              Dismiss
            </button>
          </div>
        </Card>
      )}

      {errorReason && (
        <Card>
          <div className="flex items-center justify-between">
            <p className="font-body text-[15px] font-semibold text-danger">
              {OAUTH_MESSAGES[errorReason] ?? "Gmail could not be connected. Try again; contact the app owner if it continues."}
            </p>
            <button type="button" onClick={dismissRedirectParams} className="font-body text-[13px] text-text-secondary">
              Dismiss
            </button>
          </div>
        </Card>
      )}

      <Card>
        <div className="flex flex-col gap-4">
          <StatusSection health={health} justConnected={connected} />
          {health.errorDetail && health.runStatus !== "success" && <details className="break-words text-xs text-text-secondary"><summary className="cursor-pointer">Technical details</summary><p className="mt-2">{health.errorDetail}</p></details>}
          {backfillMutation.isError && <p role="alert" className="text-sm text-danger">{errorText(backfillMutation.error, "Run backfill again to resume from the last saved page.")}</p>}
          {(health.lastAttemptedRun || health.lastSuccessfulRun) && <ActivityTimeline health={health} backfill={backfillResult} />}
          <p className="rounded-lg bg-light-purple p-4 font-body text-sm text-text-secondary">Gmail access is read-only, with your explicit consent, to find and parse transaction emails. NayaSpend cannot send, change or delete email.</p>

          {backfillResult && (
            <Card role="status" aria-label="Backfill progress"
              className={`border ${backfillMutation.isPending ? "border-border" : backfillMutation.isError ? "border-danger" : "border-success"}`}>
              <div className={`mb-4 flex items-center gap-2 ${backfillMutation.isPending ? "text-accent" : backfillMutation.isError ? "text-danger" : "text-success"}`}>
                {backfillMutation.isPending
                  ? <SpinnerIcon data-testid="pending-icon" aria-hidden="true" className={reduceMotion ? "" : "animate-spin"} />
                  : backfillMutation.isError
                    ? <WarningIcon data-testid="error-icon" aria-hidden="true" />
                    : <CheckIcon data-testid="success-icon" aria-hidden="true" />}
                <h2 className="font-display text-[18px] font-bold">
                  {backfillMutation.isPending ? "Scanning your inbox..." : backfillMutation.isError ? "Backfill stopped" : "Backfill complete"}
                </h2>
              </div>
              <div className={`grid grid-cols-3 gap-2 [&>div>div>span:last-child]:text-[24px] ${backfillResult.fetchFailed > 0 ? "sm:grid-cols-4" : ""}`}>
                <div className="min-w-0 rounded-md bg-silver-frost p-3"><StatDisplay label="Scanned" value={String(backfillResult.processed)} /></div>
                <div className="min-w-0 rounded-md bg-silver-frost p-3"><StatDisplay label="Added" value={String(backfillResult.committed)} /></div>
                <div className="min-w-0 rounded-md bg-silver-frost p-3"><StatDisplay label="Needs review" value={String(backfillResult.quarantined)} /></div>
                {backfillResult.fetchFailed > 0 && <div className="min-w-0 rounded-md bg-silver-frost p-3"><StatDisplay label="Failed to fetch" value={String(backfillResult.fetchFailed)} /></div>}
              </div>
            </Card>
          )}
          {!backfillMutation.isPending && (
            <div>
              <Button variant="secondary" onClick={() => backfillMutation.mutate()}>Run backfill now</Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
