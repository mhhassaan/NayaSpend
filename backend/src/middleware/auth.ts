import { AppError, respondError } from "../errors";
import { drizzle } from "drizzle-orm/d1";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { validateSession } from "../services/sessionStore";

export type AuthUser = { id: number; email: string; displayName: string };

type Env = { DB: D1Database };

export const requireAuth: MiddlewareHandler<{
  Bindings: Env;
  Variables: { user: AuthUser };
}> = async (c, next) => {
  const token = getCookie(c, "session");
  if (!token) return respondError(c, new AppError("unauthenticated", 401, "You're signed out. Sign in again.", "Sign in with Google to continue."));

  const user = await validateSession(drizzle(c.env.DB), token);
  if (!user) return respondError(c, new AppError("session_expired", 401, "Your session expired. Sign in again.", "Sign in with Google to continue."));

  c.set("user", user);
  await next();
};
