import { apiClient } from "../../api/client";
import { ApiError } from "../../api/errors";
import type { Bill, Transaction } from "../../types/transaction";
import type { CaptureHealthData } from "../capture/model";

// The query functions behind the query keys the pages and the navigation share. One
// definition per key, so a cache entry never depends on which component fetched it first.

/** ["transactions"]: every purchase, the list Transactions, Dedup Review and Capture Health read. */
export async function fetchTransactions(): Promise<Transaction[]> {
  const res = await apiClient.transactions.$get({ query: {} });
  if (!res.ok) throw await ApiError.fromResponse(res);
  return (await res.json()) as Transaction[];
}

/** ["transactions", "pending-count"]: purchases waiting for review. A failed read counts as 0. */
export async function fetchPendingCount(): Promise<number> {
  const res = await apiClient.transactions.$get({ query: { reviewStatus: "pending_review" } });
  return res.ok ? ((await res.json()) as unknown[]).length : 0;
}

/** ["bills"] */
export async function fetchBills(): Promise<Bill[]> {
  const res = await apiClient.bills.$get();
  if (!res.ok) throw await ApiError.fromResponse(res);
  return (await res.json()) as Bill[];
}

/** ["capture-health"] */
export async function fetchCaptureHealth(): Promise<CaptureHealthData> {
  const res = await apiClient.capture.health.$get();
  if (!res.ok) throw await ApiError.fromResponse(res);
  return (await res.json()) as CaptureHealthData;
}
