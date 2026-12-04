import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { legacyError, requestErrorHandler, requireObject } from "../errors";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { getImportProgress, getOnboarding, patchOnboarding, validatePatch } from "../services/onboarding";

type Env = { DB: D1Database };

// First-run setup: the saved step and dismissals (resumable across devices) and the live numbers the
// dashboard shows while the first Gmail read runs. Everything is scoped to the signed-in user.
export const onboardingRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => c.json(await getOnboarding(drizzle(c.env.DB), c.get("user").id)))
  .patch("/", async (c) => {
    let body: Record<string, unknown>;
    try { body = requireObject(await c.req.json()); }
    catch { return legacyError(c, "Request body must be valid JSON", 400); }
    const checked = validatePatch(body);
    if ("error" in checked) return legacyError(c, checked.error, 400);
    return c.json(await patchOnboarding(drizzle(c.env.DB), c.get("user").id, checked.patch));
  })
  .get("/progress", async (c) => c.json(await getImportProgress(drizzle(c.env.DB), c.get("user").id)));
