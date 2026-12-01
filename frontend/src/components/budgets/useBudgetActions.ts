import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, errorText } from "../../api/errors";
import { apiClient } from "../../api/client";
import { showError } from "../index";
import type { Budget } from "../../types/transaction";
import { rs, type Rebalance } from "./model";

// Every change the Budgets page can make. Plain async calls that throw an ApiError; the callers decide how to show it.

async function ok(res: Response) {
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res;
}

/** The message for a failed save: a plain sentence for "you already have a plan for that", the server's words otherwise. */
export function saveError(err: unknown, category: string): string {
  if (err instanceof ApiError && err.status === 409) return `You already have a plan for ${category}. Change that one instead.`;
  return errorText(err);
}

export type BudgetActions = ReturnType<typeof useBudgetActions>;

export function useBudgetActions() {
  const qc = useQueryClient();
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["budgets"] }), [qc]);

  const create = useCallback(async (category: string, limitAmount: number) => {
    const res = await ok(await apiClient.budgets.$post({ json: { category, limitAmount, periodType: "monthly" as const } }));
    void refresh();
    return (await res.json()) as Budget;
  }, [refresh]);

  const change = useCallback(async (id: number, json: { limitAmount?: number; category?: string }) => {
    const args = { param: { id: String(id) }, json };
    const res = await ok(await apiClient.budgets[":id"].$patch(args));
    void refresh();
    return (await res.json()) as Budget;
  }, [refresh]);

  const remove = useCallback(async (id: number) => {
    await ok(await apiClient.budgets[":id"].$delete({ param: { id: String(id) } }));
    void refresh();
  }, [refresh]);

  /** Set several limits at once. Anything that did go through is put back if another one failed: nothing is left half-applied. */
  const setLimits = useCallback(async (changes: { id: number; category: string; from: number; to: number }[]) => {
    const patch = async (id: number, limitAmount: number) => {
      const args = { param: { id: String(id) }, json: { limitAmount } };
      await ok(await apiClient.budgets[":id"].$patch(args));
    };
    const settled = await Promise.allSettled(changes.map((c) => patch(c.id, c.to)));
    const failed = changes.filter((_, i) => settled[i].status === "rejected");
    if (!failed.length) { void refresh(); return { ok: true as const }; }
    const done = changes.filter((_, i) => settled[i].status === "fulfilled");
    const back = await Promise.allSettled(done.map((c) => patch(c.id, c.from)));
    void refresh();
    const stuck = done.filter((_, i) => back[i].status === "rejected").map((c) => c.category);
    return { ok: false as const, failed: failed.map((c) => c.category), stuck };
  }, [refresh]);

  /** Apply a rebalance preview. Reports honestly, and offers one Undo that puts every limit back. */
  const applyRebalance = useCallback(async (rb: Rebalance) => {
    const changes = rb.changes.map((c) => ({ id: c.plan.id, category: c.plan.category, from: c.was, to: c.now }));
    const res = await setLimits(changes);
    if (!res.ok) {
      showError(res.stuck.length
        ? `We couldn’t finish moving room between plans, and ${res.stuck.join(", ")} kept the new limit. Check your plans.`
        : `We couldn’t move room between plans (${res.failed.join(", ")}). Nothing was changed.`);
      return false;
    }
    toast(`Moved ${rs(rb.total)} between plans. Your total is unchanged.`, {
      duration: 9000,
      action: {
        label: "Undo",
        onClick: () => {
          void setLimits(changes.map((c) => ({ ...c, from: c.to, to: c.from }))).then((back) => {
            if (!back.ok) showError(`We couldn’t put every limit back (${[...back.failed, ...back.stuck].join(", ")}). Check your plans.`);
          });
        },
      },
    });
    return true;
  }, [setLimits]);

  /** Delete a plan, with an Undo that makes it again. */
  const deletePlan = useCallback(async (plan: { id: number; category: string; limit: number }) => {
    await remove(plan.id);
    toast(`Deleted the ${plan.category} plan.`, {
      duration: 9000,
      action: {
        label: "Undo",
        onClick: () => { void create(plan.category, plan.limit).catch((err) => showError(saveError(err, plan.category))); },
      },
    });
  }, [create, remove]);

  return useMemo(() => ({ create, change, remove, setLimits, applyRebalance, deletePlan }), [create, change, remove, setLimits, applyRebalance, deletePlan]);
}
