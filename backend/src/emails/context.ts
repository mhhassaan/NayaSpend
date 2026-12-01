import type { ConfigEnv } from "../config";

type EmailContextEnv = Partial<Pick<ConfigEnv, "APP_URL" | "ENV_NAME">>;

/** Public web app origin used for links in emails (no trailing slash). */
export function appUrl(env: EmailContextEnv): string {
  return (env.APP_URL?.trim() || "https://nayaspend.app").replace(/\/+$/, "");
}

/** "live" or "dev", shown in owner emails so the two Workers can't be confused. */
export function envLabel(env: EmailContextEnv): string {
  return env.ENV_NAME?.trim() || "live";
}
