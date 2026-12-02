import { ApiError } from "./errors";
import { API_BASE } from "./base";

export type GmailStatus = "connected" | "needs_reconnect" | "not_connected";
export type NotificationKey = "budgetAlerts" | "billReminders" | "captureProblems" | "trialCheckins";
export type NotificationPrefs = Record<NotificationKey, boolean>;
export type AccountSession = { handle: string; device: string; createdAt: string; expiresAt: string; current: boolean };
export type AccountRule = { id: number; vendor: string; category: string };
export type AccountData = {
  profile: { id: number; email: string; displayName: string; avatarUrl: string | null; createdAt: string };
  gmail: { status: GmailStatus; address?: string | null; lastSuccessfulRun: string | null; errorType: string | null; errorDetail: string | null };
  notifications: NotificationPrefs;
  sessions: AccountSession[];
  rules: AccountRule[];
};

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${API_BASE}/account${path}`, {
    method, credentials: "include",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status === 401) window.dispatchEvent(new Event("nayaspend:session-expired"));
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}

export const accountApi = {
  get: () => request<AccountData>(""),
  setNotifications: (changes: Partial<NotificationPrefs>) => request<NotificationPrefs>("/notifications", "PATCH", changes),
  revokeSession: (handle: string) => request<void>(`/sessions/${encodeURIComponent(handle)}`, "DELETE"),
  revokeOthers: () => request<{ signedOut: number }>("/sessions/revoke-others", "POST"),
  deleteRule: (id: number) => request<void>(`/rules/${id}`, "DELETE"),
  disconnectGmail: () => request<void>("/gmail/disconnect", "POST"),
  deleteData: (confirm: string) => request<void>("/data", "DELETE", { confirm }),
  exportUrl: (format: "csv" | "json") => `${API_BASE}/account/export?format=${format}`,
  connectUrl: (reconnect: boolean) => `${API_BASE}/auth/gmail/${reconnect ? "reconnect" : "connect"}`,
};
