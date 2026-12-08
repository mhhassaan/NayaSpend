import { ApiError } from "../../api/errors";
import { useQueries, useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import type { Budget, Bill, Transaction } from "../../types/transaction";
import { subscriptionsApi } from "../../api/subscriptions";
import { currentMonth, eligible, shiftMonth, type Month, type Day } from "./model";
async function read<T>(response: Promise<Response>): Promise<T> {
  const res = await response;
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res.json() as Promise<T>;
}
export function useDashboardData(month: string) {
  const monthQuery = useQuery({
    queryKey: ["trends", month],
    queryFn: () => read<Month>(apiClient.trends.$get({
      query: {
        month
      }
    })),
    retry: false,
    placeholderData: previous => previous
  });
  const daily = useQuery({
    queryKey: ["daily", month],
    queryFn: () => read<{
      days: Day[];
    }>(apiClient.trends.daily.$get({
      query: {
        month
      }
    })),
    retry: false
  });
  // Last month's days, for "against last month by the same day".
  const previousDaily = useQuery({
    queryKey: ["daily", shiftMonth(month, -1)],
    queryFn: () => read<{
      days: Day[];
    }>(apiClient.trends.daily.$get({
      query: {
        month: shiftMonth(month, -1)
      }
    })),
    retry: false
  });
  const years = useQuery({
    queryKey: ["trend-years"],
    queryFn: () => read<{
      years: {
        year: string;
        spentCents: number;
        receivedCents: number;
      }[];
    }>(apiClient.trends.years.$get()),
    retry: false
  });
  // Month totals for every year that has data, for the month ruler and last month's comparison.
  const thisYear = Number(currentMonth().slice(0, 4));
  const firstYear = Math.max(2020, Math.min(thisYear, ...(years.data?.years ?? []).map((y) => Number(y.year)).filter(Number.isFinite)));
  const yearList = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => String(firstYear + i));
  const history = useQueries({
    queries: yearList.map((y) => ({
      queryKey: ["dashboard-history", y],
      queryFn: () => read<{ months: Month[] }>(apiClient.trends.history.$get({ query: { months: "12", end: `${y}-12` } })),
      retry: false,
    })),
    combine: (results) => ({
      data: results.every((r) => r.data) ? { months: results.flatMap((r) => r.data!.months) } : undefined,
      months: results.flatMap((r) => r.data?.months ?? []),
      error: results.find((r) => r.error)?.error ?? null,
      refetch: () => results.forEach((r) => void r.refetch()),
    }),
  });
  const firstMonth = `${firstYear}-01`;
  const budgets = useQuery({
    queryKey: ["budgets"],
    queryFn: () => read<Budget[]>(apiClient.budgets.$get()),
    retry: false
  });
  const bills = useQuery({
    queryKey: ["bills"],
    queryFn: () => read<Bill[]>(apiClient.bills.$get()),
    retry: false
  });
  // Subscriptions join the bills in "coming up". A failure here is quiet: the section just counts bills.
  const subscriptions = useQuery({
    queryKey: ["subscriptions"],
    queryFn: subscriptionsApi.list,
    retry: false
  });
  const transactions = useQuery({
    queryKey: ["dashboard-transactions"],
    queryFn: async () => (await read<Transaction[]>(apiClient.transactions.$get({
      query: {
        reviewStatus: "committed"
      }
    }))).filter(eligible),
    retry: false
  });
  return {
    monthQuery,
    history,
    firstMonth,
    daily,
    previousDaily,
    years,
    budgets,
    bills,
    subscriptions,
    transactions
  };
}
