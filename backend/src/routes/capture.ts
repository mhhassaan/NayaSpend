import { captureErrorDetail, captureErrorType, legacyError, requestErrorHandler } from "../errors";
import { suggestionContext } from "../services/suggestionContext";
import { eq } from "drizzle-orm";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { captureRuns } from "../db/schema";
import { getGmailClient } from "../services/gmailCredentialStore";
import { runBackfill } from "../adapters/gmailAdapter";
import type { ConfigEnv } from "../config";

type Env = ConfigEnv & {
  DB: D1Database;
};

// [Phase 8 Task 5] Chained so `typeof captureRoutes` carries every route's
// schema -- see the identical fix/explanation in index.ts.
export const captureRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/health", async (c) => {
    const db = drizzle(c.env.DB);
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, c.get("user").id));

    if (!run) {
      // A brand-new, never-run installation is a normal state the frontend's
      // Capture Health page must render, not an error -- so this is 200, not 404.
      return c.json({
        runStatus: "job_did_not_run",
        lastAttemptedRun: null,
        lastSuccessfulRun: null,
        errorType: null,
        errorDetail: null,
      });
    }

    return c.json(run);
  })
  .post("/backfill", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    let client;
    try { client = await getGmailClient(db, c.env, userId); }
    catch (err) {
      const values = { userId, lastAttemptedRun: new Date().toISOString(), runStatus: "api_call_failed" as const, errorType: captureErrorType(err), errorDetail: captureErrorDetail(err) };
      const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
      if (run) await db.update(captureRuns).set(values).where(eq(captureRuns.id, run.id));
      else await db.insert(captureRuns).values(values);
      throw err;
    }

    if (!client) {
      return legacyError(c, "Connect Gmail before starting a backfill. Open Capture health and choose Connect Gmail.", 409, "gmail_not_connected");
    }

    const result = await runBackfill(db, client, c.get("user").id, suggestionContext(c));
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    return c.json({ ...result, ...(run?.runStatus === "api_call_failed" ? { failure: { code: run.errorType ?? "unknown", message: "Gmail capture could not finish. Check Capture health for the next step." } } : {}) });
  });
