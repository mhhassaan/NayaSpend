import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { captureRuns } from "../db/schema";

// One capture run per user at a time. The hourly cron, the retry queue (including the
// run the OAuth callback queues), POST /capture/check and POST /capture/backfill all
// read and move the same checkpoint, so two at once would race on it. The lease is
// claimed with one conditional UPDATE, so exactly one caller wins, and it expires by
// itself so a run that crashed (or a Worker that was evicted) cannot block the user
// for longer than this.
//
// The longest run is a sweep (at most 20 message fetches) followed by one backfill
// chunk (at most 25), a minute or two in practice.
export const CAPTURE_LEASE_MS = 5 * 60_000;

/**
 * Claim this user's capture lease. Returns false when another run holds it
 * (and has not expired). Creates the capture_runs row if the user has none yet.
 */
export async function acquireCaptureLease(db: DrizzleD1Database, userId: number, nowMs = Date.now()): Promise<boolean> {
  const [existing] = await db.select({ id: captureRuns.id }).from(captureRuns).where(eq(captureRuns.userId, userId));
  if (!existing) await db.insert(captureRuns).values({ userId, runStatus: "job_did_not_run" });
  const claimed = await db.update(captureRuns)
    .set({ leaseUntil: new Date(nowMs + CAPTURE_LEASE_MS).toISOString() })
    .where(and(eq(captureRuns.userId, userId), or(isNull(captureRuns.leaseUntil), lt(captureRuns.leaseUntil, new Date(nowMs).toISOString()))))
    .returning({ id: captureRuns.id });
  return claimed.length > 0;
}

/** Give the lease back. Safe to call when it was never taken or has already expired. */
export async function releaseCaptureLease(db: DrizzleD1Database, userId: number): Promise<void> {
  await db.update(captureRuns).set({ leaseUntil: null }).where(eq(captureRuns.userId, userId));
}

/**
 * Run `task` under the user's lease. Returns `{ ran: false }` without calling it when
 * another run holds the lease. The lease is always released afterwards, even if the task throws.
 */
export async function withCaptureLease<T>(db: DrizzleD1Database, userId: number, task: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  if (!(await acquireCaptureLease(db, userId))) return { ran: false };
  try {
    return { ran: true, value: await task() };
  } finally {
    try { await releaseCaptureLease(db, userId); } catch { /* the lease expires by itself */ }
  }
}
