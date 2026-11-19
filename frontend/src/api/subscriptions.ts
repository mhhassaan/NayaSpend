import { ApiError } from "./errors";
import { API_BASE } from "./base";

export type Interval = "weekly" | "monthly" | "quarterly" | "yearly";
export type SubscriptionRow = {
  id: number; displayName: string; kind: "subscription" | "trial";
  status: "active" | "watching" | "ended" | "dismissed";
  amountCents: number | null; interval: Interval | null; nextDueDate: string | null;
  firstSeenOn: string; lastChargedOn: string | null; trialEndsOn: string | null;
  source: string; convertedFromTrial: number; cardLabel: string | null; authorizedOn: string | null;
  daysUntilDue: number | null; overdue: boolean; daysSinceAuthorized: number; daysLeft: number | null;
  chargeHistory: { date: string; amountCents: number }[];
};
export type SubscriptionData = {
  connected: boolean;
  summary: { activeCount: number; trialCount: number; trialsEndingSoonCount: number; monthlyEquivalentCents: number;
    nextDue: { name: string; date: string; amountCents: number | null } | null; dueNext7DaysCents: number };
  subscriptions: SubscriptionRow[]; trials: SubscriptionRow[]; ended: SubscriptionRow[];
};
export type SubscriptionInput = { name?: string; amountCents?: number | null; interval?: Interval | null;
  nextDueDate?: string | null; trialEndsOn?: string | null; trialDays?: number;
  status?: "dismissed" | "active"; kind?: "subscription" | "trial" };

async function request<T>(path = "", method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${API_BASE}/subscriptions${path}`, { method, credentials: "include",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (response.status === 401) window.dispatchEvent(new Event("nayaspend:session-expired"));
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}
export const subscriptionsApi = {
  list: () => request<SubscriptionData>(),
  update: (id: number, body: SubscriptionInput) => request<SubscriptionRow>(`/${id}`, "PATCH", body),
  create: (body: SubscriptionInput) => request<SubscriptionRow>("", "POST", body),
  remove: (id: number) => request<void>(`/${id}`, "DELETE"),
  refresh: () => request<{ detected: number }>("/refresh", "POST"),
  rescan: (pageToken?: string) => request<{ fetched: number; newAuthorizations: number; nextPageToken: string | null }>("/rescan", "POST", { pageToken }),
};
