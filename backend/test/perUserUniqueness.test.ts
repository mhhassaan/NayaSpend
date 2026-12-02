import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { captureRuns, cardAuthorizations, transactions } from "../src/db/schema";
import { runBackfill, runCaptureSweep } from "../src/adapters/gmailAdapter";
import { rescanAuthorizations } from "../src/services/subscriptionRescan";
import type { GmailClient, GmailMessage } from "../src/adapters/gmailClient";
import { seedUserAndSession } from "./helpers/authedRequest";
import { authorizationEmail } from "./fixtures/cardAuthorizations";
import { cleanTransactionEmail } from "./fixtures/nayapayEmails";

// Audit B5: gmail_message_id and statement_row_key used to be unique across ALL users, so a second account
// reading the same mailbox (or the same message id) silently got nothing. They are unique per user now.

const db = () => drizzle(env.DB);
function clientFor(emails: GmailMessage[]): GmailClient {
  return {
    async listMessages() { return { messages: emails.map(({ id }) => ({ id })) }; },
    async getMessage(id) { return emails.find((email) => email.id === id)!; },
  };
}
let userId: number;
let otherId: number;
beforeEach(async () => {
  userId = (await seedUserAndSession(db())).userId;
  otherId = (await seedUserAndSession(db())).userId;
});
const email = { ...cleanTransactionEmail, id: "shared-message-id" };
const rowsOf = (owner: number) => db().select().from(transactions).where(eq(transactions.userId, owner));

describe("transactions.gmail_message_id is unique per user", () => {
  test("two accounts reading the same message each get their own row (backfill)", async () => {
    expect(await runBackfill(db(), clientFor([email]), userId)).toMatchObject({ committed: 1 });
    expect(await runBackfill(db(), clientFor([email]), otherId)).toMatchObject({ committed: 1 });
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await rowsOf(otherId)).toHaveLength(1);
  });

  test("two accounts reading the same message each get their own row (live sweep)", async () => {
    expect(await runCaptureSweep(db(), clientFor([email]), userId)).toMatchObject({ outcome: "success", committed: 1 });
    expect(await runCaptureSweep(db(), clientFor([email]), otherId)).toMatchObject({ outcome: "success", committed: 1 });
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await rowsOf(otherId)).toHaveLength(1);
  });

  test("the same user re-reading a message is still a no-op", async () => {
    await runBackfill(db(), clientFor([email]), userId);
    await db().update(captureRuns).set({ backfillCompletedAt: null, backfillPageToken: null });
    await runBackfill(db(), clientFor([email]), userId);
    expect(await rowsOf(userId)).toHaveLength(1);
  });

  test("the database refuses the same message twice for one user but accepts it for two", async () => {
    const row = (owner: number) => ({ userId: owner, amount: -1, date: "2026-11-01", vendorRaw: "x", vendorNormalized: "x", source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: "m-1" });
    await db().insert(transactions).values(row(userId));
    await db().insert(transactions).values(row(otherId));
    await expect(db().insert(transactions).values(row(userId))).rejects.toThrow();
  });

  test("rows with no message id (statements, typed) never conflict with each other", async () => {
    const row = { userId, amount: -1, date: "2026-11-01", vendorRaw: "x", vendorNormalized: "x", source: "manual_missed", provenance: "{}", reviewStatus: "committed" };
    await db().insert(transactions).values([row, row]);
    expect(await rowsOf(userId)).toHaveLength(2);
  });
});

describe("card_authorizations.gmail_message_id is unique per user", () => {
  test("two accounts each store the same authorization email, and a replay adds nothing", async () => {
    const auth = authorizationEmail();
    await runBackfill(db(), clientFor([auth]), userId);
    await runBackfill(db(), clientFor([auth]), otherId);
    const rows = await db().select().from(cardAuthorizations);
    expect(rows.map((r) => r.userId).sort()).toEqual([userId, otherId].sort());
    expect(rows.every((r) => r.gmailMessageId === auth.id)).toBe(true);

    await db().update(captureRuns).set({ backfillCompletedAt: null, backfillPageToken: null });
    await runBackfill(db(), clientFor([auth]), userId);
    expect(await db().select().from(cardAuthorizations)).toHaveLength(2);
  });

  test("the history rescan uses the same per-user target", async () => {
    const auth = authorizationEmail();
    const client = clientFor([auth]);
    expect(await rescanAuthorizations(db(), client, userId, "2026-12-01")).toMatchObject({ newAuthorizations: 1 });
    expect(await rescanAuthorizations(db(), client, otherId, "2026-12-01")).toMatchObject({ newAuthorizations: 1 });
    expect(await rescanAuthorizations(db(), client, userId, "2026-12-01")).toMatchObject({ newAuthorizations: 0 });
    expect(await db().select().from(cardAuthorizations)).toHaveLength(2);
  });
});

describe("the migrated schema", () => {
  test("has the per-user unique indexes and none of the old global ones", async () => {
    const { results } = await env.DB.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('transactions', 'card_authorizations')").all<{ name: string; tbl_name: string; sql: string | null }>();
    const byName = Object.fromEntries(results.map((r) => [r.name, r]));
    expect(byName["transactions_user_gmail_message_id_unique"].sql).toMatch(/UNIQUE INDEX.*\(`user_id`, `gmail_message_id`\)/);
    expect(byName["transactions_user_statement_row_key_unique"].sql).toMatch(/UNIQUE INDEX.*\(`user_id`, `statement_row_key`\)/);
    expect(byName["card_authorizations_user_gmail_message_id_unique"].sql).toMatch(/UNIQUE INDEX.*\(`user_id`, `gmail_message_id`\)/);
    expect(byName["authorizations_user_merchant"]).toBeDefined();
    expect(byName["transactions_gmail_message_id_unique"]).toBeUndefined();
    expect(byName["transactions_statement_row_key_unique"]).toBeUndefined();
    expect(Object.keys(byName).filter((n) => n.startsWith("sqlite_autoindex_card_authorizations"))).toEqual([]); // the inline UNIQUE is gone
  });
});
