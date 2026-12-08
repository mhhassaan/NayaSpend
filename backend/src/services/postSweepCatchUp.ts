import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { GmailClient } from "../adapters/gmailClient";
import type { SuggestionOptions } from "./llmSuggestionService";
import { runBillNoticeCatchUp, type BillNoticeCatchUpResult } from "./billNoticeCatchUp";
import { runLogoCatchUp } from "./logoCatchUp";
import { runPendingReread, type RereadResult } from "./rereadPending";
import { runTimeCatchUp } from "./timeCatchUp";

/**
 * Everything that runs after a clean sweep, inside the same capture lease, on what is left of the
 * run's Gmail fetch budget (the sweep's own fetches are already spent): first the re-read of pending
 * email rows (more valuable: it turns review work into finished rows), then the bill-notice catch-up
 * (notices capture skipped before it could read them become bills), then the logo catch-up on whatever
 * budget remains. Together they never call getMessage more than `fetchBudgetLeft` times.
 * If an earlier pass hit a Gmail error the later ones are skipped: Gmail is not answering well right now.
 * First of all, older rows get their time of day from what is already stored (no Gmail calls).
 */
export async function runPostSweepCatchUp(
  db: DrizzleD1Database, client: GmailClient, userId: number, fetchBudgetLeft: number, suggestions?: SuggestionOptions
): Promise<{ reread: RereadResult; notices: BillNoticeCatchUpResult }> {
  await runTimeCatchUp(db, userId);
  const reread = await runPendingReread(db, client, userId, fetchBudgetLeft, suggestions);
  const notices: BillNoticeCatchUpResult = { checked: 0, applied: 0, unparsed: 0, notFound: 0, fetches: 0, stopped: false };
  if (reread.stopped) return { reread, notices };
  const afterReread = fetchBudgetLeft - reread.fetches;
  const caughtUp = await runBillNoticeCatchUp(db, client, userId, afterReread);
  if (!caughtUp.stopped) await runLogoCatchUp(db, client, userId, afterReread - caughtUp.fetches);
  return { reread, notices: caughtUp };
}
