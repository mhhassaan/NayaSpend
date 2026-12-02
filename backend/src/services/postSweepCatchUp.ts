import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { GmailClient } from "../adapters/gmailClient";
import type { SuggestionOptions } from "./llmSuggestionService";
import { runLogoCatchUp } from "./logoCatchUp";
import { runPendingReread, type RereadResult } from "./rereadPending";

/**
 * Everything that runs after a clean sweep, inside the same capture lease, on what is left of the
 * run's Gmail fetch budget (the sweep's own fetches are already spent): first the re-read of pending
 * email rows (more valuable: it turns review work into finished rows), then the logo catch-up on
 * whatever budget remains. Together they never call getMessage more than `fetchBudgetLeft` times.
 * If the re-read hit a Gmail error the logo pass is skipped: Gmail is not answering well right now.
 */
export async function runPostSweepCatchUp(
  db: DrizzleD1Database, client: GmailClient, userId: number, fetchBudgetLeft: number, suggestions?: SuggestionOptions
): Promise<{ reread: RereadResult }> {
  const reread = await runPendingReread(db, client, userId, fetchBudgetLeft, suggestions);
  if (!reread.stopped) await runLogoCatchUp(db, client, userId, fetchBudgetLeft - reread.fetches);
  return { reread };
}
