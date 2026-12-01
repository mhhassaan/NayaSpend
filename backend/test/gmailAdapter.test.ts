import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRuns, captureSkippedMessages, cardAuthorizations, transactions } from "../src/db/schema";
import { runBackfill, runCaptureSweep } from "../src/adapters/gmailAdapter";
import { parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import {
  cleanTransactionEmail,
  malformedLayoutEmail,
  pkrFormatEmail,
  promoEmailNoAmount,
  realWorldSpendEmail,
} from "./fixtures/nayapayEmails";
import { GmailApiError, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";

let userId: number;
beforeEach(async () => {
  ({ userId } = await seedUserAndSession(drizzle(env.DB)));
});

describe("parseNayaPayEmail", () => {
  test("parses a clean 'Rs. 1,250.00' transaction email to 125000 cents", () => {
    const result = parseNayaPayEmail(cleanTransactionEmail);
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.amountCents).toBe(125000);
      expect(result.vendorRaw).toContain("Starbucks");
    }
  });

  test("parses a 'PKR 500' format email to 50000 cents", () => {
    const result = parseNayaPayEmail(pkrFormatEmail);
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.amountCents).toBe(50000);
    }
  });

  test("a matching subject with no amount anywhere is skipped (not a receipt), not thrown", () => {
    const result = parseNayaPayEmail(promoEmailNoAmount);
    expect(result).toMatchObject({ confidence: "skip", code: "no_money_token" });
  });

  test("a matching email with money but no receipt labels is low-confidence", () => {
    expect(parseNayaPayEmail(quarantineBait).confidence).toBe("low");
  });

  test("a malformed/unexpected body layout with no amount is skipped, not thrown", () => {
    expect(parseNayaPayEmail(malformedLayoutEmail).confidence).toBe("skip");
  });

  test("[real-world] parses NayaPay's actual 'You spent' email template (Amount Paid / Merchant Details labels, no 'spent' in the body)", () => {
    const result = parseNayaPayEmail(realWorldSpendEmail);
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.amountCents).toBe(247100);
      expect(result.vendorRaw).toContain("KHAYABAN PHARMACYY");
    }
  });

  // [Live-data regression] A real captured email had a "reply to this
  // email" disclaimer sitting between the amount and the Merchant Details
  // section -- the old at/to scan matched "this email" there and never
  // reached the real merchant name below. Every vendor parsed that way in
  // production.
  test("[Live-data regression] a disclaimer sentence between the amount and Merchant Details is not mistaken for the vendor", () => {
    const result = parseNayaPayEmail({
      ...realWorldSpendEmail,
      bodyText: [
        "Your transaction was successful",
        "KHAYABAN PHARMACYY",
        "Lahore PK",
        "Online Transaction",
        "04 Nov 2026, 07:26 PM",
        "- Rs. 2,471",
        "AMOUNT DETAILS",
        "Amount Paid Rs. 2,471",
        "Service Fee (Incl. Tax) Rs. 0",
        "Total Amount Rs. 2,471",
        "If you did not authorize this transaction, please reply to this email within 24 hours.",
        "TRANSACTION DETAILS",
        "Transaction ID 896508",
        "ADDITIONAL INFORMATION",
        "Card Visa ●●●●8978",
        "Acquiring Bank -",
        "Merchant Category Drug Stores and Pharmacies",
        "Merchant Details KHAYABAN PHARMACYY",
        "Lahore PK",
        "Merchant UIC 726995912573887",
      ].join("\n"),
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.vendorRaw).toContain("KHAYABAN PHARMACYY");
      expect(result.vendorRaw).not.toContain("this email");
    }
  });

  test("a 'PKR 1250' amount with no decimal point still parses to 125000 cents", () => {
    const result = parseNayaPayEmail({
      ...pkrFormatEmail,
      subject: "You spent PKR 1250",
      bodyText: "You spent PKR 1250 to Some Vendor on 2026-10-27.",
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.amountCents).toBe(125000);
    }
  });

  test("a promotional email containing 'offers 20' is not mistaken for a Rs/PKR 20 transaction", () => {
    const result = parseNayaPayEmail({
      ...promoEmailNoAmount,
      subject: "Exclusive offers inside",
      bodyText: "Exclusive offers 20% off when you shop at Daraz. Download the app now!",
    });
    expect(result.confidence).toBe("low");
  });

  test("vendor extraction is not fooled by an early greeting like 'Welcome to NayaPay'", () => {
    const result = parseNayaPayEmail({
      ...cleanTransactionEmail,
      subject: "You spent Rs. 300",
      bodyText: "Welcome to NayaPay. You spent Rs. 300 at KFC on 2026-10-27.",
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.vendorRaw).toBe("KFC");
    }
  });

  test("an amount with 3+ decimal digits is quarantined rather than silently rounded", () => {
    const result = parseNayaPayEmail({
      ...cleanTransactionEmail,
      subject: "You spent Rs. 1,250.555",
      bodyText: "You spent Rs. 1,250.555 at Starbucks on 2026-10-27.",
    });
    expect(result.confidence).toBe("low");
  });

  test("an amount with exactly 1 decimal digit parses correctly (1250.5 -> 125050 cents)", () => {
    const result = parseNayaPayEmail({
      ...cleanTransactionEmail,
      subject: "You spent Rs. 1250.5",
      bodyText: "You spent Rs. 1250.5 at Starbucks on 2026-10-27.",
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.amountCents).toBe(125050);
    }
  });

  test("prefers an explicit date in the email body over the raw UTC receive timestamp", () => {
    // internalDate below is a UTC timestamp that would slice to a different
    // calendar date than the one explicitly stated in the body.
    const result = parseNayaPayEmail({
      ...cleanTransactionEmail,
      internalDate: String(Date.parse("2026-10-26T19:30:00Z")), // UTC date 26th, Karachi date 27th
      bodyText: "You spent Rs. 1,250.00 at Starbucks on 2026-10-27.",
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.date).toBe("2026-10-27");
    }
  });

  test("falls back to Asia/Karachi local date (UTC+5) when the body has no explicit date", () => {
    // 1761611400000 = 2025-10-28T00:50:00Z -> 2025-10-28T05:50:00+05:00,
    // still October 28 in Karachi, but let's pick a time that actually
    // crosses midnight in Karachi vs UTC: 2025-10-27T20:30:00Z is
    // 2025-10-28T01:30:00+05:00 -- UTC date is the 27th, Karachi date is the 28th.
    const result = parseNayaPayEmail({
      ...cleanTransactionEmail,
      internalDate: "1761597000000", // 2025-10-27T20:30:00Z
      bodyText: "You spent Rs. 1,250.00 at Starbucks.", // no explicit date
    });
    expect(result.confidence).toBe("high");
    if (result.confidence === "high") {
      expect(result.date).toBe("2025-10-28");
    }
  });
});

// A matching subject whose body has money but none of the receipt labels: quarantined for review.
const quarantineBait = { ...promoEmailNoAmount, bodyText: "Treat yourself with Rs. 300 off this week." };

type FakePage = { messages: { id: string }[]; nextPageToken?: string };

function fakeClient(
  pages: Record<string, FakePage>,
  bodies: Record<string, GmailMessage>,
  options?: { failGetMessageIds?: string[]; failGetErrors?: Record<string, Error>; failListOnce?: Error }
): GmailClient & { listMessagesCalls: { pageToken: string | undefined; maxResults: number }[] } {
  const listMessagesCalls: { pageToken: string | undefined; maxResults: number }[] = [];
  let listFailurePending = options?.failListOnce;

  return {
    listMessagesCalls,
    async listMessages(pageToken, maxResults) {
      listMessagesCalls.push({ pageToken, maxResults });
      if (listFailurePending) {
        const err = listFailurePending;
        listFailurePending = undefined;
        throw err;
      }
      return pages[pageToken ?? "first"] ?? { messages: [] };
    },
    async getMessage(id) {
      if (options?.failGetErrors?.[id]) throw options.failGetErrors[id];
      if (options?.failGetMessageIds?.includes(id)) {
        throw new Error(`simulated fetch failure for ${id}`);
      }
      return bodies[id];
    },
    async listHistory(_startHistoryId, _maxResults, _pageToken) {
      return { addedMessageIds: [], newHistoryId: "unused" };
    },
    async getCurrentHistoryId() {
      return "unused";
    },
  };
}

describe("runBackfill", () => {
  test("writes a high-confidence spend with a negative amount", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": cleanTransactionEmail }
    );

    await runBackfill(db, client, userId);

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].reviewStatus).toBe("committed");
    expect(rows[0].amount).toBe(-125000);
  });

  test("parses a chunk of matching messages, writes high-confidence ones as committed", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": cleanTransactionEmail }
    );

    const result = await runBackfill(db, client, userId);

    expect(result.processed).toBe(1);
    expect(result.nextPageToken).toBeNull();
    expect(result).toMatchObject({ committed: 1, quarantined: 0, fetchFailed: 0 });
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("gmail_email");
    expect(rows[0].reviewStatus).toBe("committed");
    expect(rows[0].vendorNormalized).toBe("starbucks");
  });

  test("a low-confidence parse is written as pending_review, not dropped, and carries subject/body for review", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient(
      { first: { messages: [{ id: "m-promo" }] } },
      { "m-promo": quarantineBait }
    );

    const result = await runBackfill(db, client, userId);

    expect(result).toMatchObject({ committed: 0, quarantined: 1, fetchFailed: 0 });
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].reviewStatus).toBe("pending_review");
    const provenance = JSON.parse(rows[0].provenance);
    expect(provenance.quarantineReason).toBeDefined();
    expect(provenance.subject).toBe(quarantineBait.subject);
    expect(provenance.bodyExcerpt).toContain(quarantineBait.bodyText.slice(0, 20));
  });

  test("persists nextPageToken to capture_runs so an interruption can resume", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }], nextPageToken: "page2token" } },
      { "m-clean": cleanTransactionEmail }
    );

    const result = await runBackfill(db, client, userId);

    expect(result.nextPageToken).toBe("page2token");
    const [run] = await db.select().from(captureRuns);
    expect(run.backfillPageToken).toBe("page2token");
    expect(run.backfillCompletedAt).toBeNull();
  });

  test("resuming from a saved pageToken does not reprocess the first page", async () => {
    const db = drizzle(env.DB);
    await db.insert(captureRuns).values({ userId, runStatus: "job_did_not_run", backfillPageToken: "page2token" });
    const client = fakeClient(
      { page2token: { messages: [{ id: "m-pkr" }] } },
      { "m-pkr": pkrFormatEmail }
    );

    const result = await runBackfill(db, client, userId);

    expect(result.processed).toBe(1);
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1); // only m-pkr, never a page-1 message
  });

  test("[C1] passes maxMessagesPerChunk through as Gmail's own maxResults, never truncating a returned page after the fact", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": cleanTransactionEmail }
    );

    await runBackfill(db, client, userId, { maxMessagesPerChunk: 7 });

    expect(client.listMessagesCalls[0].maxResults).toBe(7);
  });

  test("the first backfill page is small (10) so numbers land fast; later pages are 25", async () => {
    const db = drizzle(env.DB);
    const first = fakeClient({ first: { messages: [], nextPageToken: "p2" } }, {});
    await runBackfill(db, first, userId);
    expect(first.listMessagesCalls[0].maxResults).toBe(10);

    const second = fakeClient({ p2: { messages: [] } }, {});
    await runBackfill(db, second, userId);
    expect(second.listMessagesCalls[0].maxResults).toBe(25);
  });

  test("[C3] once backfill is marked complete, a later call does not contact Gmail again or reprocess anything", async () => {
    const db = drizzle(env.DB);
    const completingClient = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } }, // no nextPageToken -> backfill finishes
      { "m-clean": cleanTransactionEmail }
    );
    await runBackfill(db, completingClient, userId);
    const [afterFirstRun] = await db.select().from(captureRuns);
    expect(afterFirstRun.backfillCompletedAt).not.toBeNull();

    const secondClient = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": cleanTransactionEmail }
    );
    const result = await runBackfill(db, secondClient, userId);

    expect(result.processed).toBe(0);
    expect(secondClient.listMessagesCalls).toHaveLength(0);
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1); // still just the one from the first run
  });

  test("[C2] re-running the exact same chunk (simulating a retry after an interruption) does not create duplicate transactions", async () => {
    const db = drizzle(env.DB);
    const page: FakePage = { messages: [{ id: "m-clean" }], nextPageToken: "page2token" };
    const client1 = fakeClient({ first: page }, { "m-clean": cleanTransactionEmail });
    await runBackfill(db, client1, userId);

    // Simulate "the checkpoint never advanced" by resetting it back to
    // the same starting point and re-running against the same messages.
    await db.update(captureRuns).set({ backfillPageToken: null, backfillCompletedAt: null });
    const client2 = fakeClient({ first: page }, { "m-clean": cleanTransactionEmail });
    await runBackfill(db, client2, userId);

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1); // not 2 -- onConflictDoNothing on gmailMessageId
  });

  test("[B1] a 404 message is skipped for good: recorded as message_not_found, the page still advances", async () => {
    const db = drizzle(env.DB);
    const { GmailApiError } = await import("../src/adapters/gmailClient");
    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }, { id: "m-pkr" }], nextPageToken: "page2" } },
      { "m-clean": cleanTransactionEmail, "m-pkr": pkrFormatEmail },
      { failGetErrors: { "m-clean": new GmailApiError(404, "message_fetch_failed", "gone") } }
    );

    const result = await runBackfill(db, client, userId);

    expect(result).toMatchObject({ processed: 1, committed: 1, fetchFailed: 0, nextPageToken: "page2" });
    const rows = await db.select().from(transactions);
    expect(rows.map((r) => r.vendorNormalized)).toEqual(["daraz online store"]);
    const skipped = await db.select().from(captureSkippedMessages);
    expect(skipped).toMatchObject([{ gmailMessageId: "m-clean", reason: "message_not_found" }]);
    const [run] = await db.select().from(captureRuns);
    expect(run).toMatchObject({ runStatus: "success", backfillPageToken: "page2" });
  });

  test("[B1] any other fetch error stops the chunk: rows already built are kept, the page token does NOT move, the real error type is recorded", async () => {
    const db = drizzle(env.DB);
    await db.insert(captureRuns).values({ userId, runStatus: "success", backfillPageToken: "page1", lastSuccessfulRun: "2026-11-01T00:00:00.000Z" });
    const { GmailApiError } = await import("../src/adapters/gmailClient");
    const client = fakeClient(
      { page1: { messages: [{ id: "m-clean" }, { id: "m-pkr" }], nextPageToken: "page2" } },
      { "m-clean": cleanTransactionEmail, "m-pkr": pkrFormatEmail },
      { failGetErrors: { "m-pkr": new GmailApiError(429, "rate_limit", "slow down") } }
    );

    const result = await runBackfill(db, client, userId);

    expect(result).toMatchObject({ processed: 1, committed: 1, fetchFailed: 1, nextPageToken: "page1" });
    expect((await db.select().from(transactions)).map((r) => r.gmailMessageId)).toEqual(["m-clean"]);
    const [run] = await db.select().from(captureRuns);
    expect(run).toMatchObject({ runStatus: "partial", errorType: "rate_limit", backfillPageToken: "page1", backfillCompletedAt: null, lastSuccessfulRun: "2026-11-01T00:00:00.000Z" });

    // The retry lists the same page again and the unfetched mail is picked up; stored mail is idempotent.
    const retry = fakeClient(
      { page1: { messages: [{ id: "m-clean" }, { id: "m-pkr" }] } },
      { "m-clean": cleanTransactionEmail, "m-pkr": pkrFormatEmail }
    );
    await runBackfill(db, retry, userId);
    expect(await db.select().from(transactions)).toHaveLength(2);
    expect((await db.select().from(captureRuns))[0]).toMatchObject({ runStatus: "success", errorType: null });
  });

  test("[B1] a fetch error before anything was handled is a plain api_call_failed, and a finished backfill is not marked complete", async () => {
    const db = drizzle(env.DB);
    const { GmailApiError } = await import("../src/adapters/gmailClient");
    const client = fakeClient({ first: { messages: [{ id: "m-clean" }] } }, { "m-clean": cleanTransactionEmail }, { failGetErrors: { "m-clean": new GmailApiError(401, "auth_failure", "expired") } });
    await runBackfill(db, client, userId);
    const [run] = await db.select().from(captureRuns);
    expect(run).toMatchObject({ runStatus: "api_call_failed", errorType: "auth_failure", backfillCompletedAt: null });
  });

  test("backfill applies the same scope rule as the sweep: foreign senders and unmatched subjects are skipped and recorded", async () => {
    const db = drizzle(env.DB);
    const stranger = { ...cleanTransactionEmail, id: "m-stranger", from: "Shop <hello@example.com>" };
    const promo = { ...cleanTransactionEmail, id: "m-promo2", subject: "Your weekly digest", bodyText: "Hi." };
    const client = fakeClient({ first: { messages: [{ id: "m-clean" }, { id: "m-stranger" }, { id: "m-promo2" }] } }, { "m-clean": cleanTransactionEmail, "m-stranger": stranger, "m-promo2": promo });
    await runBackfill(db, client, userId);
    expect(await db.select().from(transactions)).toHaveLength(1);
    expect((await db.select().from(captureSkippedMessages)).map((r) => r.reason).sort()).toEqual(["sender_not_nayapay", "unmatched_subject"]);
  });

  test("backfill does not seed or use the history cursor", async () => {
    const db = drizzle(env.DB);
    const client = fakeClient({ first: { messages: [{ id: "m-clean" }] } }, { "m-clean": cleanTransactionEmail });
    client.getCurrentHistoryId = async () => { throw new Error("history is no longer used"); };
    await runBackfill(db, client, userId);
    expect((await db.select().from(captureRuns))[0].pollingHistoryId).toBeNull();
  });

  test("[I1] a whole-page Gmail API failure does not advance or clear the checkpoint, and records the error type", async () => {
    const db = drizzle(env.DB);
    await db.insert(captureRuns).values({ userId, runStatus: "job_did_not_run", backfillPageToken: "page5token" });
    const { GmailApiError } = await import("../src/adapters/gmailClient");
    const client = fakeClient(
      {},
      {},
      { failListOnce: new GmailApiError(401, "auth_failure", "token expired") }
    );

    const result = await runBackfill(db, client, userId);

    expect(result.processed).toBe(0);
    const [run] = await db.select().from(captureRuns);
    expect(run.backfillPageToken).toBe("page5token"); // unchanged
    expect(run.backfillCompletedAt).toBeNull();
    expect(run.runStatus).toBe("api_call_failed");
    expect(run.errorType).toBe("auth_failure");
  });

  test("a committed Gmail transaction is dedup-checked against an existing statement_import transaction", async () => {
    const db = drizzle(env.DB);
    await db.insert(transactions).values({ userId,
      amount: -125000,
      date: "2026-10-27",
      vendorRaw: "Starbucks Coffee",
      vendorNormalized: "starbucks coffee",
      category: "Coffee",
      source: "statement_import",
      provenance: "{}",
      reviewStatus: "committed",
    });

    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": { ...cleanTransactionEmail, bodyText: "You spent Rs. 1,250.00 at Starbucks on 2026-10-27." } }
    );
    await runBackfill(db, client, userId);

    const [gmailRow] = await db.select().from(transactions).where(eq(transactions.source, "gmail_email"));
    expect(gmailRow.dedupGroupId).not.toBeNull();
  });

  test("a quarantined Gmail transaction is never dedup-checked", async () => {
    const db = drizzle(env.DB);
    await db.insert(transactions).values({ userId,
      amount: 0,
      date: "2026-10-27",
      vendorRaw: "(unavailable)",
      vendorNormalized: "(unavailable)",
      category: "Uncategorized",
      source: "statement_import",
      provenance: "{}",
      reviewStatus: "committed",
    });

    const client = fakeClient(
      { first: { messages: [{ id: "m-promo" }] } },
      { "m-promo": quarantineBait }
    );
    await runBackfill(db, client, userId);

    const [gmailRow] = await db.select().from(transactions).where(eq(transactions.source, "gmail_email"));
    expect(gmailRow.dedupGroupId).toBeNull();
  });

  test("[I2] a dedup check that throws does not crash the whole chunk or lose the already-committed rows", async () => {
    const db = drizzle(env.DB);
    const dedupEngine = await import("../src/services/dedupEngine");
    const spy = vi.spyOn(dedupEngine, "runDedupCheck").mockRejectedValueOnce(new Error("simulated D1 blip"));

    const client = fakeClient(
      { first: { messages: [{ id: "m-clean" }] } },
      { "m-clean": cleanTransactionEmail }
    );

    const result = await runBackfill(db, client, userId);

    expect(result.processed).toBe(1); // the row still landed
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].reviewStatus).toBe("committed");
    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("success"); // the chunk itself still succeeded

    spy.mockRestore();
  });

});

// ---- live sweep ----------------------------------------------------------

type SweepClient = GmailClient & { queries: (string | undefined)[]; fetched: string[] };

/** A fake Gmail whose listMessages returns `ids` (optionally paged) and getMessage serves `bodies`. */
function sweepClient(ids: string[], bodies: Record<string, GmailMessage>, options?: { failGet?: Record<string, Error>; pageSize?: number; failList?: Error }): SweepClient {
  const queries: (string | undefined)[] = [];
  const fetched: string[] = [];
  const pageSize = options?.pageSize ?? 1000;
  return {
    queries, fetched,
    async listMessages(pageToken, _max, query) {
      queries.push(query);
      if (options?.failList) throw options.failList;
      const start = pageToken ? Number(pageToken) : 0;
      const end = start + pageSize;
      return { messages: ids.slice(start, end).map((id) => ({ id })), nextPageToken: end < ids.length ? String(end) : undefined };
    },
    async getMessage(id) {
      fetched.push(id);
      const failure = options?.failGet?.[id];
      if (failure) throw failure;
      return bodies[id];
    },
    async listHistory() { throw new Error("history must not be used for detection"); },
    async getCurrentHistoryId() { throw new Error("history must not be used for detection"); },
  };
}

const msg = (id: string, overrides: Partial<GmailMessage> = {}): GmailMessage => ({ ...cleanTransactionEmail, id, threadId: `t-${id}`, ...overrides });
const skipRows = async () => drizzle(env.DB).select().from(captureSkippedMessages);
const runRow = async () => (await drizzle(env.DB).select().from(captureRuns))[0];

describe("runCaptureSweep", () => {
  test("lists NayaPay mail with an after: bound, stores new receipts and persists the run counters", async () => {
    const db = drizzle(env.DB);
    const client = sweepClient(["m-clean"], { "m-clean": cleanTransactionEmail });

    const result = await runCaptureSweep(db, client, userId);

    expect(client.queries[0]).toMatch(/^from:nayapay\.com after:\d+$/);
    expect(result).toMatchObject({ outcome: "success", processed: 1, committed: 1, complete: true });
    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reviewStatus: "committed", amount: -125000 });
    expect(JSON.parse(rows[0].provenance).receivedAt).toBe(new Date(Number(cleanTransactionEmail.internalDate)).toISOString());
    const run = await runRow();
    expect(run).toMatchObject({ runStatus: "success", errorType: null, lastRunScanned: 1, lastRunCommitted: 1, lastRunQuarantined: 0, lastRunSkipped: 0, lastRunFetchFailed: 0 });
    expect(run.lastReceiptAt).toBe(new Date(Number(cleanTransactionEmail.internalDate)).toISOString());
    expect(run.pollingHistoryId).toBeNull(); // the history cursor is no longer used
  });

  test("first window is 7 days; later windows trail the last complete sweep by a day", async () => {
    const db = drizzle(env.DB);
    const first = sweepClient([], {});
    await runCaptureSweep(db, first, userId);
    const after = Number(first.queries[0]!.split("after:")[1]) * 1000;
    expect(Date.now() - after).toBeGreaterThan(6.9 * 86_400_000);
    expect(Date.now() - after).toBeLessThan(7.1 * 86_400_000);
    const run = await runRow();
    expect(Date.now() - Date.parse(run.sweepAfter!)).toBeGreaterThan(0.9 * 86_400_000);
    expect(Date.now() - Date.parse(run.sweepAfter!)).toBeLessThan(1.1 * 86_400_000);

    const second = sweepClient([], {});
    await runCaptureSweep(db, second, userId);
    expect(Number(second.queries[0]!.split("after:")[1])).toBe(Math.floor(Date.parse(run.sweepAfter!) / 1000));
  });

  test("a quiet sweep is healthy, not an error", async () => {
    const db = drizzle(env.DB);
    const result = await runCaptureSweep(db, sweepClient([], {}), userId);
    expect(result).toMatchObject({ outcome: "success", processed: 0, scanned: 0 });
    expect((await runRow()).runStatus).toBe("success");
  });

  test("ids already stored as a row, an authorization or a skip record are never fetched again", async () => {
    const db = drizzle(env.DB);
    await db.insert(transactions).values({ userId, amount: -1, date: "2026-10-27", vendorRaw: "x", vendorNormalized: "x", category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: "m-row" });
    await db.insert(cardAuthorizations).values({ userId, gmailMessageId: "m-auth", merchantRaw: "x", originalRaw: "x", merchantNormalized: "x", cardLabel: "Visa Physical-0000", authorizedOn: "2026-10-27", createdAt: "2026-10-27" });
    await db.insert(captureSkippedMessages).values({ userId, gmailMessageId: "m-skip", reason: "unmatched_subject", subject: "s", subjectKey: "s", seenAt: "2026-10-27" });
    const client = sweepClient(["m-row", "m-auth", "m-skip", "m-clean"], { "m-clean": cleanTransactionEmail });

    await runCaptureSweep(db, client, userId);

    expect(client.fetched).toEqual(["m-clean"]);
  });

  test("the same email is handled identically whether or not it carries the INBOX label: detection is by query, not by label", async () => {
    const db = drizzle(env.DB);
    const client = sweepClient(["m-clean"], { "m-clean": cleanTransactionEmail });
    await runCaptureSweep(db, client, userId);
    expect(client.queries.every((q) => !q?.includes("label"))).toBe(true);
    expect(await db.select().from(transactions)).toHaveLength(1);
  });

  test("sender rule: a subdomain is accepted; lookalike and display-name tricks are skipped, recorded and never refetched", async () => {
    const db = drizzle(env.DB);
    const bodies = {
      sub: msg("sub", { from: "NayaPay <service@mail.nayapay.com>" }),
      evil: msg("evil", { from: "NayaPay <service@nayapay.com.evil.io>" }),
      display: msg("display", { from: '"service@nayapay.com" <evil@example.com>' }),
    };
    const client = sweepClient(["sub", "evil", "display"], bodies);
    await runCaptureSweep(db, client, userId);

    expect((await db.select().from(transactions)).map((r) => r.gmailMessageId)).toEqual(["sub"]);
    expect((await skipRows()).map((r) => [r.gmailMessageId, r.reason]).sort()).toEqual([["display", "sender_not_nayapay"], ["evil", "sender_not_nayapay"]]);
    expect(await runRow()).toMatchObject({ lastRunSkipped: 2 });

    const again = sweepClient(["sub", "evil", "display"], bodies);
    await runCaptureSweep(db, again, userId);
    expect(again.fetched).toEqual([]);
  });

  test("a failed DKIM verdict on a NayaPay-looking sender is skipped as sender_not_authenticated", async () => {
    const db = drizzle(env.DB);
    const forged = msg("forged", { authenticationResults: "mx.google.com; dkim=fail header.i=@nayapay.com; spf=pass smtp.mailfrom=service@nayapay.com" });
    await runCaptureSweep(db, sweepClient(["forged"], { forged }), userId);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect((await skipRows())[0]).toMatchObject({ gmailMessageId: "forged", reason: "sender_not_authenticated" });
  });

  test("an unrecognised NayaPay subject is recorded in the census with its digits collapsed, and no row is made", async () => {
    const db = drizzle(env.DB);
    const promo = msg("promo", { subject: "Your Eid offer of 25% is live \u{1F389}", bodyText: "Download the app." });
    await runCaptureSweep(db, sweepClient(["promo"], { promo }), userId);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect((await skipRows())[0]).toMatchObject({ reason: "unmatched_subject", subjectKey: "Your Eid offer of #% is live" });
  });

  test("scope tightening: a matching subject with no amount anywhere is skipped and counted, never queued for review", async () => {
    const db = drizzle(env.DB);
    const bodies = {
      cashback: msg("cashback", { subject: "You got 20% cashback this Eid!", bodyText: "Spend more, earn more." }),
      feedback: msg("feedback", { subject: "You sent feedback", bodyText: "Thanks for your note." }),
      card: msg("card", { subject: "Your card was reversed", bodyText: "We replaced your card." }),
    };
    await runCaptureSweep(db, sweepClient(["cashback", "feedback", "card"], bodies), userId);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect((await skipRows()).map((r) => r.reason)).toEqual(["no_money_token", "no_money_token", "no_money_token"]);
    expect(await runRow()).toMatchObject({ lastRunSkipped: 3, lastRunQuarantined: 0 });
  });

  test("a promo that does contain money but no receipt labels is quarantined for review, not committed", async () => {
    const db = drizzle(env.DB);
    const promo = msg("voucher", { subject: "You got Rs. 500 cashback voucher", bodyText: "Use your Rs. 500 voucher at any partner store." });
    await runCaptureSweep(db, sweepClient(["voucher"], { voucher: promo }), userId);
    const [row] = await db.select().from(transactions);
    expect(row).toMatchObject({ reviewStatus: "pending_review", amount: 0 });
    expect(JSON.parse(row.provenance).quarantineReason).toBeTruthy();
  });

  test("a failed transaction and a bill notice are skipped with their own reasons", async () => {
    const db = drizzle(env.DB);
    const bodies = {
      failed: msg("failed", { subject: "An online transaction of Rs.621.79 at Some Shop failed", bodyText: "Your online transaction of Rs. 621.79 at Some Shop failed because of insufficient funds." }),
      bill: msg("bill", { subject: "You've got a new bill from PTCL \u{1F9FE}", bodyText: "Your bill from PTCL for Rs. 5,890 is ready." }),
    };
    await runCaptureSweep(db, sweepClient(["failed", "bill"], bodies), userId);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect((await skipRows()).map((r) => [r.gmailMessageId, r.reason]).sort()).toEqual([["bill", "bill_notice"], ["failed", "failed_transaction"]]);
  });

  test("a 404 is permanent: recorded as message_not_found, the rest of the run continues, status stays success and it is never refetched", async () => {
    const db = drizzle(env.DB);
    const client = sweepClient(["gone", "m-clean"], { "m-clean": cleanTransactionEmail }, { failGet: { gone: new GmailApiError(404, "message_fetch_failed", "gone") } });
    const result = await runCaptureSweep(db, client, userId);

    expect(result).toMatchObject({ outcome: "success", committed: 1, complete: true });
    expect((await skipRows())[0]).toMatchObject({ gmailMessageId: "gone", reason: "message_not_found" });
    expect((await runRow()).runStatus).toBe("success");
    const again = sweepClient(["gone", "m-clean"], {}, {});
    await runCaptureSweep(db, again, userId);
    expect(again.fetched).toEqual([]);
  });

  test("a transient fetch error aborts the run as partial: earlier mail is kept, the window and last success do not move, the real error type is recorded", async () => {
    const db = drizzle(env.DB);
    await db.insert(captureRuns).values({ userId, runStatus: "success", sweepAfter: "2026-11-01T00:00:00.000Z", lastSuccessfulRun: "2026-11-20T00:00:00.000Z" });
    const client = sweepClient(["m-clean", "m-pkr", "m-after"], { "m-clean": cleanTransactionEmail, "m-pkr": pkrFormatEmail, "m-after": msg("m-after") }, { failGet: { "m-pkr": new GmailApiError(503, "google_unavailable", "down") } });

    const result = await runCaptureSweep(db, client, userId);

    expect(result).toMatchObject({ outcome: "partial", committed: 1, fetchFailed: 1, complete: false });
    expect(client.fetched).toEqual(["m-clean", "m-pkr"]); // stopped at the failure
    expect((await db.select().from(transactions)).map((r) => r.gmailMessageId)).toEqual(["m-clean"]);
    const run = await runRow();
    expect(run).toMatchObject({ runStatus: "partial", errorType: "google_unavailable", sweepAfter: "2026-11-01T00:00:00.000Z", lastSuccessfulRun: "2026-11-20T00:00:00.000Z", lastRunFetchFailed: 1 });
  });

  test("a transient error on the very first message is a plain api_call_failed with that error type", async () => {
    const db = drizzle(env.DB);
    const client = sweepClient(["m-clean"], {}, { failGet: { "m-clean": new GmailApiError(429, "rate_limit", "slow down") } });
    const result = await runCaptureSweep(db, client, userId);
    expect(result.outcome).toBe("failed");
    expect(await runRow()).toMatchObject({ runStatus: "api_call_failed", errorType: "rate_limit" });
  });

  test("a non-Gmail exception while fetching also aborts rather than being skipped", async () => {
    const db = drizzle(env.DB);
    const client = sweepClient(["m-clean"], {}, { failGet: { "m-clean": new Error("socket hang up") } });
    await runCaptureSweep(db, client, userId);
    expect(await runRow()).toMatchObject({ runStatus: "api_call_failed", errorType: "unknown" });
    expect(await db.select().from(transactions)).toHaveLength(0);
  });

  test("a list failure records the real error type and stores nothing", async () => {
    const db = drizzle(env.DB);
    await runCaptureSweep(db, sweepClient([], {}, { failList: new GmailApiError(401, "auth_failure", "expired") }), userId);
    expect(await runRow()).toMatchObject({ runStatus: "api_call_failed", errorType: "auth_failure" });
  });

  test("the per-run fetch budget leaves the rest for the next tick, and the window only moves once everything is handled", async () => {
    const db = drizzle(env.DB);
    const ids = Array.from({ length: 30 }, (_, i) => `b${i}`);
    const bodies = Object.fromEntries(ids.map((id) => [id, msg(id, { subject: "Your Eid offer", bodyText: "Download the app." })]));
    const first = sweepClient(ids, bodies, { pageSize: 10 });
    const r1 = await runCaptureSweep(db, first, userId, { maxMessagesPerChunk: 20 });
    expect(first.fetched).toHaveLength(20);
    expect(r1.complete).toBe(false);
    const window1 = (await runRow()).sweepAfter!;
    expect(Date.now() - Date.parse(window1)).toBeGreaterThan(6.9 * 86_400_000); // still the original 7-day window

    const second = sweepClient(ids, bodies, { pageSize: 10 });
    const r2 = await runCaptureSweep(db, second, userId, { maxMessagesPerChunk: 20 });
    expect(second.fetched).toHaveLength(10);
    expect(r2.complete).toBe(true);
    expect(Date.now() - Date.parse((await runRow()).sweepAfter!)).toBeLessThan(1.1 * 86_400_000);
    expect(await skipRows()).toHaveLength(30);
  });

  test("a long gap heals by itself: the window starts at the stored bound and the missed receipt is captured (replaces history_expired)", async () => {
    const db = drizzle(env.DB);
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    await db.insert(captureRuns).values({ userId, runStatus: "success", sweepAfter: old, pollingHistoryId: "expired-and-ignored" });
    const client = sweepClient(["m-clean"], { "m-clean": cleanTransactionEmail });
    await runCaptureSweep(db, client, userId);
    expect(client.queries[0]).toBe(`from:nayapay.com after:${Math.floor(Date.parse(old) / 1000)}`);
    expect(await db.select().from(transactions)).toHaveLength(1);
  });

  test("the logo fileId from the HTML is stored on the row", async () => {
    const db = drizzle(env.DB);
    const logo = msg("logo", { logoFileId: "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65dc46e6b0ec43633e964144.png" });
    await runCaptureSweep(db, sweepClient(["logo"], { logo }), userId);
    expect((await db.select().from(transactions))[0].logoFileId).toBe("UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65dc46e6b0ec43633e964144.png");
  });

  test("an unparsable card authorization is recorded as authorization_unparsed instead of vanishing", async () => {
    const db = drizzle(env.DB);
    const odd = msg("odd-auth", { subject: "Card Authorization", bodyText: "You have authorized SOME SHOP on Amex Gold-1234." });
    await runCaptureSweep(db, sweepClient(["odd-auth"], { "odd-auth": odd }), userId);
    expect((await skipRows())[0]).toMatchObject({ reason: "authorization_unparsed" });
  });

  test("PayPak and UnionPay authorizations parse", async () => {
    const db = drizzle(env.DB);
    const bodies = {
      pk: msg("pk", { subject: "Card Authorization", bodyText: "You have authorized SOME SHOP PK on PayPak Virtual-1234." }),
      up: msg("up", { subject: "Card Authorization", bodyText: "You have authorized OTHER SHOP US on UnionPay Physical-5678." }),
    };
    await runCaptureSweep(db, sweepClient(["pk", "up"], bodies), userId);
    expect((await db.select().from(cardAuthorizations)).map((a) => a.cardLabel).sort()).toEqual(["PayPak Virtual-1234", "UnionPay Physical-5678"]);
  });
});

test("[Review Focus] runCaptureSweep scoped to one user never reads or changes another user's capture state", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  const [original] = await db.insert(captureRuns).values({ userId: other.userId, runStatus: "success", sweepAfter: "2026-10-01T00:00:00.000Z", pollingHistoryId: "other-history" }).returning();
  await db.insert(captureSkippedMessages).values({ userId: other.userId, gmailMessageId: "m-clean", reason: "unmatched_subject", subject: "s", subjectKey: "s", seenAt: "2026-10-01" });
  const client = sweepClient(["m-clean"], { "m-clean": cleanTransactionEmail });
  await runCaptureSweep(db, client, userId);
  const rows = await db.select().from(captureRuns);
  expect(rows).toHaveLength(2);
  expect(rows.find((r) => r.userId === other.userId)).toEqual(original);
  expect(client.fetched).toEqual(["m-clean"]); // the other user's skip record does not hide it from this user
  expect((await db.select().from(transactions)).map((r) => r.userId)).toEqual([userId]);
  expect((await skipRows()).filter((r) => r.gmailMessageId === "m-clean")).toHaveLength(1);
});

test("[Review Focus] two users may each hold a skip record for the same message id", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  const promo = msg("shared", { subject: "Your Eid offer", bodyText: "Hello." });
  await runCaptureSweep(db, sweepClient(["shared"], { shared: promo }), userId);
  await runCaptureSweep(db, sweepClient(["shared"], { shared: promo }), other.userId);
  expect((await skipRows()).map((r) => r.userId).sort()).toEqual([userId, other.userId].sort());
});


test("[Review Focus] runBackfill scoped to one user's capture_runs row never reads or advances another user's checkpoint", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  const [original] = await db.insert(captureRuns).values({ userId: other.userId, runStatus: "success", backfillPageToken: "other-page", backfillCompletedAt: "2026-10-01", pollingHistoryId: "other-history" }).returning();
  const client = fakeClient({ first: { messages: [] } }, {});
  client.listHistory = async () => { throw new Error("must not read another user's history"); };
  await runBackfill(db, client, userId);
  const rows = await db.select().from(captureRuns);
  expect(rows).toHaveLength(2);
  expect(rows.find(r => r.userId === other.userId)).toEqual(original);
  const own = rows.find(r => r.userId === userId)!;
  expect(own.runStatus).toBe("success");
  expect(own.pollingHistoryId).toBeNull();
});
test("[Review Focus] every transaction row runBackfill inserts has the calling user's userId", async () => {
  const db = drizzle(env.DB);

  const low = { ...quarantineBait, id: "low", from: cleanTransactionEmail.from };
  const client = fakeClient({ first: { messages: [{ id: "high" }, { id: "low" }] } }, { high: cleanTransactionEmail, low });
  client.listHistory = async () => ({ addedMessageIds: ["high", "low"], newHistoryId: "200" });
  await runBackfill(db, client, userId);
  const rows = await db.select().from(transactions);
  expect(rows.map(r => r.reviewStatus).sort()).toEqual(["committed", "pending_review"]);
  expect(rows.map(r => r.userId)).toEqual([userId, userId]);
});

test("[Review Focus] identical purchases belonging to different users are never dedup matched", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  await db.insert(transactions).values({ userId: other.userId, amount: -125000, date: "2026-10-27", vendorRaw: "Starbucks", vendorNormalized: "starbucks", category: "Coffee", source: "statement_import", provenance: "{}", reviewStatus: "committed" });
  const client = fakeClient({ first: { messages: [{ id: "m-clean" }] } }, { "m-clean": { ...cleanTransactionEmail, bodyText: "You spent Rs. 1,250.00 at Starbucks on 2026-10-27." } });
  await runBackfill(db, client, userId);
  const rows = await db.select().from(transactions);
  expect(rows).toHaveLength(2);
  expect(rows.every(r => r.dedupGroupId === null)).toBe(true);
  expect(rows.map(r => r.userId).sort()).toEqual([userId, other.userId].sort());
});
