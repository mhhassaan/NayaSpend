import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, test, vi } from "vitest";
import { cardAuthorizations, captureRuns, subscriptions, transactions } from "../src/db/schema";
import { matchesNayaPayScope, runBackfill, runCaptureSweep } from "../src/adapters/gmailAdapter";
import { NAYAPAY_QUERY, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";
import { rescanAuthorizations } from "../src/services/subscriptionRescan";
import { seedUserAndSession } from "./helpers/authedRequest";
import { authorizationEmail } from "./fixtures/cardAuthorizations";
import * as subscriptionService from "../src/services/subscriptionService";

function clientFor(emails: GmailMessage[]): GmailClient {
  return { listMessages: vi.fn(async () => ({ messages: emails.map(({ id }) => ({ id })) })),
    getMessage: vi.fn(async id => emails.find(e => e.id === id)!),
    getCurrentHistoryId: async () => "100", listHistory: async () => ({ addedMessageIds: emails.map(e => e.id), newHistoryId: "200" }) };
}
describe("authorization capture", () => {
  test("scope and Gmail query include authorizations", () => {
    expect(NAYAPAY_QUERY).toContain('subject:"Card Authorization"');
    expect(matchesNayaPayScope(authorizationEmail())).toBe(true);
    expect(matchesNayaPayScope(authorizationEmail("GitHub", { from: "other@example.com" }))).toBe(false);
  });
  test("backfill authorizations never enter transactions or quarantine; replay is idempotent", async () => {
    const db = drizzle(env.DB), { userId } = await seedUserAndSession(db);
    const client = clientFor([authorizationEmail()]);
    expect(await runBackfill(db, client, userId)).toMatchObject({ processed: 1, committed: 0, quarantined: 0, authorizationCount: 1 });
    expect(await db.select().from(transactions)).toEqual([]);
    expect(await db.select().from(cardAuthorizations)).toHaveLength(1);
    expect(await db.select().from(subscriptions)).toMatchObject([{ kind: "trial" }]);
    await db.update(captureRuns).set({ backfillCompletedAt: null });
    await runBackfill(db, client, userId);
    expect(await db.select().from(cardAuthorizations)).toHaveLength(1);
    expect(await db.select().from(transactions)).toEqual([]);
  });
  test("poll handles authorization, hold and malformed authorization without review rows", async () => {
    const db = drizzle(env.DB), { userId } = await seedUserAndSession(db);
    await db.insert(captureRuns).values({ userId, runStatus: "success", pollingHistoryId: "100" });
    const client = clientFor([authorizationEmail(), authorizationEmail("GOOGLE *TEMPORARY HOLD g.co/helppay#GB", { id: "hold" }), authorizationEmail("Acme", { id: "broken", bodyText: "changed layout" })]);
    await runCaptureSweep(db, client, userId);
    await runCaptureSweep(db, client, userId);
    expect(await db.select().from(cardAuthorizations)).toHaveLength(2);
    expect(await db.select().from(transactions)).toEqual([]);
    expect(await db.select().from(subscriptions)).toHaveLength(1);
  });
  test("rescan caps page, forwards cursor and reports only newly inserted authorizations", async () => {
    const db = drizzle(env.DB), { userId } = await seedUserAndSession(db), client = clientFor([authorizationEmail()]);
    client.listMessages = vi.fn(async () => ({ messages: [{ id: "authorization-1" }], nextPageToken: "next" }));
    expect(await rescanAuthorizations(db, client, userId, "2026-11-19", "previous")).toEqual({ fetched: 1, newAuthorizations: 1, nextPageToken: "next" });
    expect(client.listMessages).toHaveBeenCalledWith("previous", 50, 'from:nayapay.com subject:"Card Authorization"');
    expect((await rescanAuthorizations(db, client, userId, "2026-11-19", "previous")).newAuthorizations).toBe(0);
  });
  test("failed page fetch is retryable with no partial writes", async () => {
    const db = drizzle(env.DB), { userId } = await seedUserAndSession(db), client = clientFor([authorizationEmail(), authorizationEmail("Acme", { id: "failed" })]);
    client.getMessage = async id => { if (id === "failed") throw new Error("network"); return authorizationEmail(); };
    await expect(rescanAuthorizations(db, client, userId, "2026-11-19")).rejects.toThrow("network");
    expect(await db.select().from(cardAuthorizations)).toEqual([]);
  });
  test("a failed detector never fails or rolls back capture", async () => {
    const db = drizzle(env.DB), { userId } = await seedUserAndSession(db);
    const spy = vi.spyOn(subscriptionService, "refreshSubscriptions").mockRejectedValueOnce(new Error("detector unavailable"));
    try {
      await expect(runBackfill(db, clientFor([authorizationEmail()]), userId)).resolves.toMatchObject({ processed: 1 });
      expect(await db.select().from(cardAuthorizations)).toHaveLength(1);
      expect((await db.select().from(captureRuns))[0].runStatus).toBe("success");
    } finally { spy.mockRestore(); }
  });
});
