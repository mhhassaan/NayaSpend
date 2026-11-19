import { ApiError, errorText } from "../api/errors";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiClient } from "../api/client";
import { setSessionUser } from "../lib/session";

type AuthStatus = "pending" | "authenticated" | "unauthenticated";

export function RequireAuth({ children, redirectTo = "/login" }: { children: ReactNode; redirectTo?: string }) {
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<AuthStatus>("pending");

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const expired = () => setStatus("unauthenticated");
    window.addEventListener("nayaspend:session-expired", expired);
    apiClient.auth.google.me
      .$get()
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok && res.status !== 401) throw await ApiError.fromResponse(res);
        if (res.ok) {
          try { setSessionUser(await res.json()); } catch { /* the shell falls back to a generic label */ }
        } else {
          setSessionUser(null);
        }
        if (cancelled) return;
        setStatus(res.ok ? "authenticated" : "unauthenticated");
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
      window.removeEventListener("nayaspend:session-expired", expired);
    };
  }, [attempt]);

  if (error) return <div role="alert" className="p-8"><p>{errorText(error)}</p><button onClick={() => setAttempt(value => value + 1)}>Retry</button></div>;

  if (status === "pending") {
    return (
      <div data-testid="auth-skeleton" className="flex min-h-screen items-center justify-center">
        <div className="h-16 w-16 animate-pulse rounded-xl bg-mid-grey" />
      </div>
    );
  }

  if (status === "unauthenticated") {
    return <Navigate to={`${redirectTo}?error=session_expired`} replace />;
  }

  return <>{children}</>;
}
