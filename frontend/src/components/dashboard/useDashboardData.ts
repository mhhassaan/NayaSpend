import { ApiError } from "../../api/errors";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import type { Budget, Bill, Transaction } from "../../types/transaction";
import { eligible, type Month, type Day } from "./model";
async function read<T>(response: Promise<Response>): Promise<T> {
  const res = await response;
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res.json() as Promise<T>;
}
export function useDashboardData(month: string) {
  const year = month.slice(0, 4);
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
  const history = useQuery({
    queryKey: ["dashboard-history", year],
    queryFn: () => read<{
      months: Month[];
    }>(apiClient.trends.history.$get({
      query: {
        months: "24",
        end: `${year}-12`
      }
    })),
    retry: false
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
    daily,
    years,
    budgets,
    bills,
    transactions
  };
}
