import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { GmailClient } from "../adapters/gmailClient";
import { matchesNayaPayScope } from "../adapters/gmailAdapter";
import { parseCardAuthorization } from "../adapters/parseCardAuthorization";
import { cardAuthorizations } from "../db/schema";
import { refreshSubscriptions } from "./subscriptionService";

export async function rescanAuthorizations(db: DrizzleD1Database, client: GmailClient, userId: number, today: string, pageToken?: string) {
  const page = await client.listMessages(pageToken, 50, 'from:nayapay.com subject:"Card Authorization"');
  // Fetch/parse the entire page before writing. A failed message leaves the
  // caller on this token; replayed inserts are safe under the unique key.
  const rows: (typeof cardAuthorizations.$inferInsert)[] = [];
  for (const { id } of page.messages) {
    const message = await client.getMessage(id);
    const parsed = matchesNayaPayScope(message) ? parseCardAuthorization(message) : null;
    if (parsed) rows.push({ ...parsed, userId, gmailMessageId: message.id, createdAt: new Date().toISOString() });
  }
  let newAuthorizations = 0;
  for (const row of rows) {
    const inserted = await db.insert(cardAuthorizations).values(row)
      .onConflictDoNothing({ target: [cardAuthorizations.userId, cardAuthorizations.gmailMessageId] }).returning({ id: cardAuthorizations.id });
    newAuthorizations += inserted.length;
  }
  await refreshSubscriptions(db, userId, today);
  return { fetched: page.messages.length, newAuthorizations, nextPageToken: page.nextPageToken ?? null };
}
