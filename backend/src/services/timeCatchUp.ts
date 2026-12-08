import { and, eq, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { receiptClock } from "../adapters/parseNayaPayEmail";
import { transactions } from "../db/schema";
import { karachiInstant } from "../utils/karachiDate";

const BATCH = 300;

/**
 * Gives older Gmail rows their time of day (transactions.occurred_at, migration 0017), so a day lists in
 * the order things happened. Migration 0017 filled rows that kept Gmail's receive time; rows saved before
 * that still hold the receipt's opening lines in provenance.bodyExcerpt, which print the time. No Gmail
 * calls: it only reads what is stored. A row whose excerpt has no clock stays NULL and sorts after timed rows.
 */
export async function runTimeCatchUp(db: DrizzleD1Database, userId: number): Promise<{ checked: number; filled: number }> {
  const rows = await db.select({ id: transactions.id, date: transactions.date, provenance: transactions.provenance })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), isNull(transactions.occurredAt), isNull(transactions.deletedAt)))
    .limit(BATCH);
  const updates = [];
  for (const row of rows) {
    let prov: { bodyExcerpt?: unknown; receivedAt?: unknown } = {};
    try { prov = JSON.parse(row.provenance) ?? {}; } catch { /* unreadable provenance: leave the row untimed */ }
    const clock = typeof prov.bodyExcerpt === "string" ? receiptClock(prov.bodyExcerpt, row.date) : undefined;
    const at = (clock ? karachiInstant(row.date, clock) : null) ?? (typeof prov.receivedAt === "string" ? prov.receivedAt : null);
    if (at) updates.push(db.update(transactions).set({ occurredAt: at }).where(and(eq(transactions.id, row.id), eq(transactions.userId, userId), isNull(transactions.occurredAt))));
  }
  if (updates.length > 0) await db.batch(updates as [typeof updates[number], ...typeof updates]);
  return { checked: rows.length, filled: updates.length };
}
