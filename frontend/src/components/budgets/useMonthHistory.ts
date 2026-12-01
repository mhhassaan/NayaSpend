import { useQueries, useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import { ApiError } from "../../api/errors";
import { currentMonth, type Month } from "../dashboard/model";

// Month totals for every year that has data: the month ruler's spend, and the source of first-run suggestions.
// Same query keys as the dashboard, so the two pages share the cache.
async function read<T>(response: Promise<Response>): Promise<T> {
  const res = await response;
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res.json() as Promise<T>;
}

export function useMonthHistory() {
  const years = useQuery({
    queryKey: ["trend-years"],
    queryFn: () => read<{ years: { year: string; spentCents: number; receivedCents: number }[] }>(apiClient.trends.years.$get()),
    retry: false,
  });
  const thisYear = Number(currentMonth().slice(0, 4));
  const firstYear = Math.max(2020, Math.min(thisYear, ...(years.data?.years ?? []).map((y) => Number(y.year)).filter(Number.isFinite)));
  const yearList = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => String(firstYear + i));
  const months = useQueries({
    queries: yearList.map((y) => ({
      queryKey: ["dashboard-history", y],
      queryFn: () => read<{ months: Month[] }>(apiClient.trends.history.$get({ query: { months: "12", end: `${y}-12` } })),
      retry: false,
    })),
    combine: (results) => results.flatMap((r) => r.data?.months ?? []),
  });
  return { months, first: `${firstYear}-01` };
}
