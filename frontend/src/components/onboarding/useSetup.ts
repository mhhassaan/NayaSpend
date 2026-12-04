import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../../api/client";
import { ApiError, errorText } from "../../api/errors";
import { showError, showSuccess } from "../index";
import { useBackfill } from "../capture/useBackfill";
import { onboardingApi } from "./api";
import { FOOD_CATEGORY, needsSetupScreen, pollDelay, type ImportProgress, type OnboardingState } from "./model";
import { usePatchOnboarding, useOnboardingState } from "./useOnboarding";

export const PROGRESS_KEY = ["onboarding", "progress"] as const;

/** Everything the first read changes on the dashboard, so it fills in as the counts rise. */
const FILLS = [["trends"], ["daily"], ["trend-years"], ["dashboard-history"], ["dashboard-transactions"], ["transactions"], ["bills"], ["subscriptions"], ["capture-health"]];
function refreshDashboardData(qc: QueryClient) {
  for (const queryKey of FILLS) void qc.invalidateQueries({ queryKey });
}

export function usePageHidden() {
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return hidden;
}

export type LiveImport = {
  /** The first read of Gmail is going on: show the live card and skeletons. */
  reading: boolean;
  progress: ImportProgress | null;
  /** Why it stopped, when it did (null while all is well). */
  failure: string | null;
  retry: () => void;
  /** Stop waiting: carry on in the app, the read finishes on its own schedule. */
  carryOn: () => void;
};

export type SetupFlow = {
  /** undefined while loading, null when there is no setup to show. */
  state: OnboardingState | null | undefined;
  /** A new user who has not been through the first screens: send them to /setup. */
  toSetup: boolean;
  live: LiveImport;
  patch: ReturnType<typeof usePatchOnboarding>;
};

/**
 * The dashboard's side of setup. Coming back from Google (?connected=1) it starts reading the inbox and, while that
 * runs, asks the server for what has been found so far (every 3 seconds, not while the tab is hidden, not once it is done).
 * A reload, or another device, picks the read up again from the saved step.
 */
export function useSetup(): SetupFlow {
  const qc = useQueryClient();
  const { state } = useOnboardingState();
  const patch = usePatchOnboarding();
  const [params, setParams] = useSearchParams();
  const connectedParam = params.get("connected") === "1";
  const hidden = usePageHidden();
  const inSetup = !!state && !state.completedAt;

  // "driving": this tab is running the read. It outlives the ?connected=1 flag, which is removed from the address at once.
  const [driving, setDriving] = useState(false);
  const [finished, setFinished] = useState(false);
  const started = useRef(false);
  const inSetupRef = useRef(inSetup);
  inSetupRef.current = inSetup;

  const onFinished = useCallback(() => {
    setDriving(false);
    setFinished(true);
    refreshDashboardData(qc);
    if (inSetupRef.current) patch({ step: "app" });
    onboardingApi.progress().then((p) => {
      qc.setQueryData(PROGRESS_KEY, p);
      if (!p) return;
      showSuccess(p.review > 0 ? `Done. ${p.review} purchase${p.review === 1 ? "" : "s"} need a quick look.` : "Done. Nothing needs a look. Suspiciously tidy.");
    }).catch(() => showSuccess("Done reading your emails."));
  }, [qc, patch]);
  const backfill = useBackfill(onFinished, { quiet: true });

  const readingContext = connectedParam || driving || (inSetup && state?.step === "reading");
  const progressQuery = useQuery({
    queryKey: PROGRESS_KEY,
    queryFn: onboardingApi.progress,
    enabled: readingContext && !finished,
    retry: false,
    refetchInterval: (query) => pollDelay(query.state.data, hidden),
    refetchOnWindowFocus: true,
  });
  const progress = progressQuery.data ?? null;

  // Back from Google: start reading, remember where we are, drop the flag from the address.
  const startRead = backfill.start;
  useEffect(() => {
    if (!connectedParam || state === undefined || started.current) return;
    started.current = true;
    setDriving(true);
    setFinished(false);
    const next = new URLSearchParams(params);
    next.delete("connected");
    setParams(next, { replace: true });
    if (state && !state.completedAt) patch({ step: "reading" });
    void startRead(true);
  }, [connectedParam, state, params, setParams, patch, startRead]);

  // Reloaded or opened on another device mid-read: pick it up from the saved step, unless something is reading already.
  useEffect(() => {
    if (started.current || connectedParam || !inSetup || state?.step !== "reading" || !progress) return;
    if (!progress.gmail.reading || progress.gmail.failed || progress.gmail.running) return;
    started.current = true;
    setDriving(true);
    void startRead(false);
  }, [connectedParam, inSetup, state?.step, progress, startRead]);

  // Watching a read that finished somewhere else (another device, or the hourly job): settle the step and show what it found.
  useEffect(() => {
    if (driving || finished || !inSetup || state?.step !== "reading" || !progress) return;
    if (!progress.gmail.connected || progress.gmail.reading || progress.gmail.running) return;
    setFinished(true);
    refreshDashboardData(qc);
    patch({ step: "app" });
  }, [driving, finished, inSetup, state?.step, progress, qc, patch]);

  // Fill the dashboard in as the counts rise.
  const seen = useRef("");
  useEffect(() => {
    if (!progress) return;
    const key = `${progress.emails}/${progress.purchases}/${progress.bills}/${progress.subscriptions}/${progress.review}`;
    if (seen.current && seen.current !== key) refreshDashboardData(qc);
    seen.current = key;
  }, [progress, qc]);

  // The tab came back: ask again at once, which also restarts the interval.
  const refetchProgress = progressQuery.refetch;
  useEffect(() => { if (!hidden && readingContext && !finished && progress) void refetchProgress(); }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  const failure = backfill.status === "error" && !progress?.gmail.running
    ? backfill.error ?? "Gmail hit a snag while reading."
    : progress?.gmail.failed ? "Gmail hit a snag while reading. Capture Health has the next step." : null;
  const reading = readingContext && !finished && !failure && (backfill.running || driving || !!progress?.gmail.reading || !!progress?.gmail.running);

  const retry = useCallback(() => { started.current = true; setDriving(true); setFinished(false); void startRead(false); }, [startRead]);
  const carryOn = useCallback(() => { if (inSetupRef.current) patch({ step: "app" }); setFinished(true); }, [patch]);

  return {
    state,
    toSetup: needsSetupScreen(state) && !connectedParam,
    live: { reading, progress, failure, retry, carryOn },
    patch,
  };
}

/** The "what should food cost you" chips: one monthly plan for Food, made through the ordinary budgets endpoint. */
export function useFoodPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rupees: number) => {
      const res = await apiClient.budgets.$post({ json: { category: FOOD_CATEGORY, limitAmount: rupees * 100, periodType: "monthly" as const } });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return rupees;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["budgets"] }); },
    onError: (err) => showError(errorText(err)),
  });
}
