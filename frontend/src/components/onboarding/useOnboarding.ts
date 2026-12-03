import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { onboardingApi } from "./api";
import type { OnboardingPatch, OnboardingState } from "./model";

export const ONBOARDING_KEY = ["onboarding"] as const;

/** Applies a patch the way the server will, so the screen moves at once and the server catches up. */
export function applyPatch(state: OnboardingState, patch: OnboardingPatch): OnboardingState {
  return {
    ...state,
    ...(patch.step ? { step: patch.step } : {}),
    ...(patch.dismissed !== undefined ? { dismissed: patch.dismissed } : {}),
    ...(patch.tipsOff !== undefined ? { tipsOff: patch.tipsOff } : {}),
    ...(patch.hintsSeen ? { hintsSeen: [...new Set([...state.hintsSeen, ...patch.hintsSeen])] } : {}),
    ...(patch.completed ? { step: "app" as const, completedAt: state.completedAt ?? new Date().toISOString() } : {}),
  };
}

/** The saved setup state: undefined while loading, null when there is none to show (and on any error). */
export function useOnboardingState(enabled = true) {
  const query = useQuery({ queryKey: ONBOARDING_KEY, queryFn: onboardingApi.get, enabled, retry: false, staleTime: 60_000, refetchOnWindowFocus: false });
  return { state: query.isPending ? undefined : query.data ?? null, isPending: query.isPending };
}

/** Saves a change to the setup state. Optimistic, and a failed save is quiet: nothing here is worth a toast. */
export function usePatchOnboarding() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: onboardingApi.patch,
    onMutate: async (patch: OnboardingPatch) => {
      await qc.cancelQueries({ queryKey: ONBOARDING_KEY });
      const before = qc.getQueryData<OnboardingState | null>(ONBOARDING_KEY);
      if (before) qc.setQueryData(ONBOARDING_KEY, applyPatch(before, patch));
      return { before };
    },
    onError: (_err, _patch, ctx) => { if (ctx?.before) qc.setQueryData(ONBOARDING_KEY, ctx.before); },
    onSuccess: (next) => { if (next) qc.setQueryData(ONBOARDING_KEY, next); },
  });
  const mutate = mutation.mutate;
  return useCallback((patch: OnboardingPatch) => mutate(patch), [mutate]);
}
