import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/errors";
import { apiClient } from "../../api/client";
import type { Bill } from "../../types/transaction";

// Every change the Bills page can make. Plain async calls that throw an ApiError; the callers decide how to show it.
// The saved bill goes straight into the cached list, so the page never shows the old date for a moment.

export type BillInput = { vendor: string; expectedAmount: number; expectedInterval: string; nextDueDate: string };

async function ok(res: Response) {
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res;
}

export type BillActions = ReturnType<typeof useBillActions>;

export function useBillActions() {
  const qc = useQueryClient();
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["bills"] }), [qc]);

  const create = useCallback(async (input: BillInput) => {
    const res = await ok(await apiClient.bills.$post({ json: input }));
    const bill = (await res.json()) as Bill;
    qc.setQueryData<Bill[]>(["bills"], (old) => (old ? [...old.filter((b) => b.id !== bill.id), bill] : [bill]));
    void refresh();
    return bill;
  }, [qc, refresh]);

  /** `onSaved` runs the moment the new bill is known, just before the list shows it. */
  const change = useCallback(async (id: number, json: Partial<BillInput>, onSaved?: (bill: Bill) => void) => {
    const args = { param: { id: String(id) }, json };
    const res = await ok(await apiClient.bills[":id"].$patch(args));
    const bill = (await res.json()) as Bill;
    onSaved?.(bill);
    qc.setQueryData<Bill[]>(["bills"], (old) => old?.map((b) => (b.id === bill.id ? bill : b)));
    void refresh();
    return bill;
  }, [qc, refresh]);

  const remove = useCallback(async (id: number) => {
    await ok(await apiClient.bills[":id"].$delete({ param: { id: String(id) } }));
    qc.setQueryData<Bill[]>(["bills"], (old) => old?.filter((b) => b.id !== id));
    void refresh();
  }, [qc, refresh]);

  return useMemo(() => ({ create, change, remove }), [create, change, remove]);
}
