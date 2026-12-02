import { and, desc, eq, isNull, isNotNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { logError } from "../errors";
import { transactions } from "../db/schema";
import { GmailApiError, type GmailClient } from "../adapters/gmailClient";

// Logo catch-up: email rows captured before logos existed have no logo_file_id.
// After a clean sweep, a few of the user's newest unchecked rows are re-fetched
// from Gmail so their merchant logo path can be stored.
//
// logo_file_id marker: NULL = never checked, '' = checked and the email has no
// specific logo (or only CATEGORYIMAGES art, or it is gone from Gmail), else the
// fileId. The frontend (MerchantLogo) and /logos treat '' like null.
export const LOGO_CATCH_UP_LIMIT = 10;

export type CatchUpResult = { filled: number; checkedNone: number; fetches: number; stopped: boolean };

/**
 * Check up to `min(LOGO_CATCH_UP_LIMIT, fetchBudget)` rows, newest first. Every
 * getMessage call counts against `fetchBudget` (the caller passes what is left of
 * the run's Gmail fetch budget). A 404 marks the row checked; any other error
 * stops the run without marking so the row is retried next time. The writes go
 * out as one D1 batch. Never throws.
 */
export async function runLogoCatchUp(db: DrizzleD1Database, client: GmailClient, userId: number, fetchBudget: number): Promise<CatchUpResult> {
  const result: CatchUpResult = { filled: 0, checkedNone: 0, fetches: 0, stopped: false };
  const limit = Math.min(LOGO_CATCH_UP_LIMIT, Math.floor(fetchBudget));
  if (limit <= 0) return result;
  try {
    const rows = await db.select({ id: transactions.id, gmailMessageId: transactions.gmailMessageId }).from(transactions)
      .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), isNull(transactions.deletedAt),
        isNotNull(transactions.gmailMessageId), isNull(transactions.logoFileId)))
      .orderBy(desc(transactions.date), desc(transactions.id)).limit(limit);

    const found = new Map<number, string>(); // row id -> value to store ('' = checked, none)
    for (const row of rows) {
      let logo: string | null | undefined;
      result.fetches++;
      try {
        logo = (await client.getMessage(row.gmailMessageId!)).logoFileId;
      } catch (err) {
        if (err instanceof GmailApiError && err.status === 404) { found.set(row.id, ""); result.checkedNone++; continue; }
        logError("capture.logo_catch_up", err, { userId });
        result.stopped = true;
        break;
      }
      if (logo) { found.set(row.id, logo); result.filled++; } else { found.set(row.id, ""); result.checkedNone++; }
    }

    const updates = [...found].map(([id, value]) =>
      db.update(transactions).set({ logoFileId: value }).where(and(eq(transactions.id, id), eq(transactions.userId, userId), isNull(transactions.logoFileId))));
    if (updates.length > 0) await db.batch(updates as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  } catch (err) {
    logError("capture.logo_catch_up", err, { userId });
    result.stopped = true;
  }
  console.log(JSON.stringify({ path: "logo_catch_up", filled: result.filled, checkedNone: result.checkedNone, fetches: result.fetches, stopped: result.stopped }));
  return result;
}
