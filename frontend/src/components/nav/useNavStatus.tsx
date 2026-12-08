import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { QueryClientContext, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountApi } from "../../api/account";
import { groupPairs } from "../../utils/dedupPairs";
import { fetchBills, fetchCaptureHealth, fetchPendingCount, fetchTransactions } from "./queries";
import { connectingPoll } from "../capture/model";
import type { CaptureHealthData } from "../capture/model";
import { useCategories } from "../categories/useCategories";
import { captureRow, nextBill, today, type CaptureRow, type NextBill } from "./model";

export type NavStatus = { pending: number; pairs: number; bill: NextBill | null; capture: CaptureRow | null };
const EMPTY: NavStatus = { pending: 0, pairs: 0, bill: null, capture: null };
const Ctx = createContext<NavStatus>(EMPTY);
export const useNavStatus = () => useContext(Ctx);

// Reads the same query keys the pages use, so the caches are shared. Anything loading or failed is
// simply left out (a zero count, no row); the navigation never raises an error of its own.
function Live({ children }: { children: ReactNode }) {
  // The user's own categories load once here, so their icons and colours show on every page.
  useCategories();
  const pendingQ = useQuery({ queryKey: ["transactions", "pending-count"], queryFn: fetchPendingCount });
  const txQ = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });
  const billsQ = useQuery({ queryKey: ["bills"], queryFn: fetchBills });
  // Right after (re)connecting Gmail the row says "checking"; re-read every few seconds until the first check lands.
  const qc = useQueryClient();
  const healthQ = useQuery({ queryKey: ["capture-health"], queryFn: fetchCaptureHealth, refetchInterval: (query) => connectingPoll(query.state.data) });
  const accountQ = useQuery({ queryKey: ["account"], queryFn: accountApi.get, refetchInterval: () => connectingPoll(qc.getQueryData<CaptureHealthData>(["capture-health"])) });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const pending = pendingQ.data, tx = txQ.data, bills = billsQ.data, health = healthQ.data, status = accountQ.data?.gmail?.status;
  const value = useMemo<NavStatus>(() => ({
    pending: typeof pending === "number" ? pending : 0,
    pairs: tx ? groupPairs(tx).length : 0,
    bill: nextBill(bills, today(now)),
    capture: health ? captureRow(health, status, now) : null,
  }), [pending, tx, bills, health, status, now]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Provides the navigation's status; with no QueryClient above it (a bare shell in a test) it provides nothing. */
export function NavStatusProvider({ children }: { children: ReactNode }) {
  const client = useContext(QueryClientContext);
  return client ? <Live>{children}</Live> : <Ctx.Provider value={EMPTY}>{children}</Ctx.Provider>;
}
