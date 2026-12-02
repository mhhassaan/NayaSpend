import { AppError, captureErrorDetail, captureErrorType, legacyError, requestErrorHandler } from "../errors";
import { suggestionContext } from "../services/suggestionContext";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { captureRuns, gmailCredentials, transactions } from "../db/schema";
import { isAwaitingFirstCheck, isStaleAuthError } from "../services/captureState";
import { getGmailClient } from "../services/gmailCredentialStore";
import { acquireCaptureLease, releaseCaptureLease } from "../services/captureLease";
import { runPostSweepCatchUp } from "../services/postSweepCatchUp";
import { runBackfill, runCaptureSweep } from "../adapters/gmailAdapter";
import type { ConfigEnv } from "../config";

type Env = ConfigEnv & {
  DB: D1Database;
};

// The newest email we read, for the "Last email read" line on Capture Health. Each gmail row stores
// when Gmail received its email (provenance.receivedAt), so the time and the vendor/amount always come
// from the same row: the committed, undeleted gmail_email row with the newest receivedAt among this
// user's newest GMAIL_SCAN rows. Rows from before receivedAt was stored carry none; if no scanned row
// has one, the newest row by purchase date is returned with `receivedAt: null` and its `date` only,
// never a time borrowed from a different email. Quarantined rows (amount 0) are not shown.
// Gmail vendors are shown as stored, as the app does (only statement_import vendors get account numbers masked).
export type LastEmail = {
  receivedAt: string | null;
  /** Purchase date (YYYY-MM-DD); what the line shows when receivedAt is null. */
  date: string;
  vendor: string;
  amount: number;
  kind: "spend" | "income";
  /** Money out to a person (a "You sent" transfer, withdrawal) rather than spend at a merchant. */
  transfer: boolean;
};
const GMAIL_SCAN = 200;
const BUSY_MESSAGE = "A Gmail check is already running for your account. Give it a minute, then try again.";
const CHECK_COOLDOWN_MS = 60_000;
const TRANSFER_KINDS = new Set(["sent", "got", "reversal", "withdrawal"]);
async function lastEmailFor(db: ReturnType<typeof drizzle>, userId: number): Promise<LastEmail | null> {
  const rows = await db.select({ vendor: transactions.vendorRaw, amount: transactions.amount, date: transactions.date, category: transactions.category, provenance: transactions.provenance }).from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), eq(transactions.reviewStatus, "committed"), isNull(transactions.deletedAt)))
    .orderBy(desc(transactions.date), desc(transactions.id)).limit(GMAIL_SCAN);
  type Picked = { row: (typeof rows)[number]; kind?: string; at?: number };
  let best: Picked | null = null;
  let first: Picked | null = null;
  for (const row of rows) {
    let prov: { receivedAt?: unknown; kind?: unknown } = {};
    try { prov = JSON.parse(row.provenance ?? "{}") ?? {}; } catch { /* unreadable provenance: treated as having no time */ }
    const kind = typeof prov.kind === "string" ? prov.kind : undefined;
    first ??= { row, kind };
    const at = typeof prov.receivedAt === "string" ? Date.parse(prov.receivedAt) : NaN;
    if (!Number.isNaN(at) && (!best || at > best.at!)) best = { row, kind, at };
  }
  const pick = best ?? first;
  if (!pick) return null;
  const { row } = pick;
  // amount is integer minor units (paisa), negative for money out; sent as a positive magnitude.
  return {
    receivedAt: pick.at !== undefined ? new Date(pick.at).toISOString() : null, date: row.date, vendor: row.vendor,
    amount: Math.abs(row.amount), kind: row.amount < 0 ? "spend" : "income",
    transfer: pick.kind ? TRANSFER_KINDS.has(pick.kind) : row.category === "Transfers",
  };
}

// [Phase 8 Task 5] Chained so `typeof captureRoutes` carries every route's
// schema -- see the identical fix/explanation in index.ts.
export const captureRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/health", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    const [credentials] = await db.select({ connectedAt: gmailCredentials.connectedAt, gmailAddress: gmailCredentials.gmailAddress }).from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
    const connectedAt = credentials?.connectedAt ?? null;
    const gmailAddress = credentials?.gmailAddress ?? null;
    const awaitingFirstCheck = isAwaitingFirstCheck(run, connectedAt);

    if (!run) {
      // A brand-new, never-run installation is a normal state the frontend's
      // Capture Health page must render, not an error -- so this is 200, not 404.
      return c.json({
        runStatus: "job_did_not_run",
        lastAttemptedRun: null,
        lastSuccessfulRun: null,
        errorType: null,
        errorDetail: null,
        connectedAt,
        gmailAddress,
        awaitingFirstCheck,
        lastEmail: await lastEmailFor(db, userId),
      });
    }

    // An auth error from before the latest reconnect describes the old login,
    // so it is not reported as the current problem.
    const stale = isStaleAuthError(run, connectedAt);
    return c.json({ ...run, ...(stale ? { errorType: null, errorDetail: null } : {}), connectedAt, gmailAddress, awaitingFirstCheck, lastEmail: await lastEmailFor(db, userId) });
  })
  .post("/backfill", async (c) => {
    const requestStartedAt = Date.now();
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

    // One capture run per user at a time (cron, queue retry, manual check, backfill).
    if (!(await acquireCaptureLease(db, userId))) {
      throw new AppError("capture_busy", 429, BUSY_MESSAGE, "Wait a minute and run it again.");
    }
    let result;
    try { result = await runBackfill(db, client, userId, suggestionContext(c)); }
    finally { await releaseCaptureLease(db, userId).catch(() => {}); }
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    // Only a failure recorded by this very call counts; an older one is not this call's news.
    const failedNow = (run?.runStatus === "api_call_failed" || run?.runStatus === "partial") && !!run.lastAttemptedRun && Date.parse(run.lastAttemptedRun) >= requestStartedAt;
    return c.json({ ...result, ...(failedNow && run ? { failure: { code: run.errorType ?? "unknown", message: "Gmail capture could not finish. Check Capture health for the next step." } } : {}) });
  })
  .post("/check", async (c) => {
    const requestStartedAt = Date.now();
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
      return legacyError(c, "Connect Gmail before checking. Open Capture health and choose Connect Gmail.", 409, "gmail_not_connected");
    }

    // One capture run per user at a time: the lease is a single conditional UPDATE, so a check that
    // overlaps the hourly cron, a queued retry, a backfill or another check gets a 429, not a race.
    if (!(await acquireCaptureLease(db, userId))) {
      throw new AppError("check_already_running", 429, "A Gmail check is already running. Give it a minute, then try again.", "Wait a minute and try again.");
    }
    let result;
    try {
      // One check a minute per user. The claim is a single conditional UPDATE, so two overlapping
      // requests cannot both pass: the loser sees the fresh lastAttemptedRun and gets the 429.
      const claimed = await db.update(captureRuns).set({ lastAttemptedRun: new Date(requestStartedAt).toISOString() })
        .where(and(eq(captureRuns.userId, userId), or(isNull(captureRuns.lastAttemptedRun), lt(captureRuns.lastAttemptedRun, new Date(requestStartedAt - CHECK_COOLDOWN_MS).toISOString()))))
        .returning({ id: captureRuns.id });
      if (claimed.length === 0) {
        throw new AppError("check_too_soon", 429, "Gmail was only just checked. Give it a minute, then try again.", "Wait a minute and try again.");
      }

      // The same live sweep the hourly cron runs (it records run state and counters itself).
      result = await runCaptureSweep(db, client, userId, suggestionContext(c));
      if (result.outcome === "success") await runPostSweepCatchUp(db, client, userId, result.fetchBudgetLeft, suggestionContext(c));
    } finally {
      await releaseCaptureLease(db, userId).catch(() => {});
    }
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, userId));
    return c.json({
      status: result.outcome, scanned: result.scanned, committed: result.committed, quarantined: result.quarantined,
      skipped: result.skipped, fetchFailed: result.fetchFailed,
      ...(result.outcome !== "success" ? { failure: { code: run?.errorType ?? "unknown", message: "Gmail could not be fully checked. Check Capture health for the next step." } } : {}),
    });
  });
