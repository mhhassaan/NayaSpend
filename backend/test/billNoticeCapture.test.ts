import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { bills, captureRuns, captureSkippedMessages, transactions } from "../src/db/schema";
import { runBackfill, runCaptureSweep } from "../src/adapters/gmailAdapter";
import { GmailApiError, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";
import { runCaptureScheduler } from "../src/services/captureScheduler";
import { runBillNoticeCatchUp } from "../src/services/billNoticeCatchUp";
import { runPostSweepCatchUp } from "../src/services/postSweepCatchUp";
import { runPendingReread } from "../src/services/rereadPending";
import { normalize } from "../src/services/categorizationEngine";
import { loadRawEmail } from "./helpers/gmailRaw";
import { seedUserAndSession } from "./helpers/authedRequest";

// Bill notices and bill payments through the real capture paths: sweep, backfill, re-read, catch-up, scheduler.

const db = () => drizzle(env.DB);
const NOW = "2026-11-20T10:00:00Z";
const OLD_FROM = "NayaPay <service@nayapay.com>";
const LOGO = "UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png";
let userId: number;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  ({ userId } = await seedUserAndSession(db()));
});
afterEach(() => vi.useRealTimers());

const mail = (id: string, subject: string, bodyText: string, received = "2026-11-05T18:47:14Z", logoFileId: string | null = null): GmailMessage =>
  ({ id, threadId: `t-${id}`, subject, bodyText, from: OLD_FROM, internalDate: String(Date.parse(received)), logoFileId });
const noticeBody = (biller: string, amount: string, due: string) =>
  `${biller} bill of Rs. ${amount} is here! Your bill from ${biller} for Rs. ${amount}, due by ${due}, is ready.\nBILLING DETAILS\nConsumer Number\n361339140387\nConsumer Name\nFatima Test\nAmount\nRs. ${amount}\nDue Date\n${due}`;
const newBill = (id: string, biller: string, amount: string, due: string, received?: string) =>
  mail(id, `You've got a new bill from ${biller} 🧾`, noticeBody(biller, amount, due), received, LOGO);
const ptclNotice = async (id = "notice1") => ({ ...(await loadRawEmail("ptcl-bill")), id });
const ptclPayment = async (id = "pay1") => ({ ...(await loadRawEmail("bill-paid")), id });

type Fake = GmailClient & { getMessage: ReturnType<typeof vi.fn>; listMessages: ReturnType<typeof vi.fn> };
function fakeClient(messages: GmailMessage[], failing: Record<string, Error> = {}): Fake {
  return {
    listMessages: vi.fn(async () => ({ messages: messages.map((m) => ({ id: m.id })) })),
    getMessage: vi.fn(async (id: string) => { if (failing[id]) throw failing[id]; return messages.find((m) => m.id === id)!; }),
  };
}
const fetched = (c: Fake) => c.getMessage.mock.calls.map((x) => String(x[0]));
async function addBill(over: Partial<typeof bills.$inferInsert> = {}, owner = userId) {
  const [row] = await db().insert(bills).values({ userId: owner, vendor: "PTCL", expectedAmount: 500000, expectedInterval: "monthly", nextDueDate: "2026-10-19", ...over }).returning();
  return row;
}
const billsOf = async (owner = userId) => (await db().select().from(bills).where(eq(bills.userId, owner))).sort((a, b) => a.id - b.id);
const skipOf = async (id: string, owner = userId) => (await db().select().from(captureSkippedMessages).where(and(eq(captureSkippedMessages.userId, owner), eq(captureSkippedMessages.gmailMessageId, id))))[0];
const txOf = async (id: string) => (await db().select().from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.gmailMessageId, id))))[0];

describe("a bill notice in the live sweep", () => {
  test("creates the bill (not a transaction), records the email as applied, and keeps no consumer details anywhere", async () => {
    const message = await ptclNotice();
    const result = await runCaptureSweep(db(), fakeClient([message]), userId);
    expect(result).toMatchObject({ outcome: "success", committed: 0, quarantined: 0, skipped: 1 });
    expect(await db().select().from(transactions)).toHaveLength(0);
    expect(await billsOf()).toEqual([expect.objectContaining({
      vendor: "PTCL", expectedAmount: 589000, expectedInterval: "monthly", nextDueDate: "2026-11-19", source: "email", logoFileId: message.logoFileId, lastReminderSentForDueDate: null,
    })]);
    expect(await skipOf("notice1")).toMatchObject({ reason: "bill_notice_applied", subject: expect.stringContaining("new bill from PTCL") });
    const everything = JSON.stringify([await billsOf(), await db().select().from(captureSkippedMessages), await db().select().from(transactions), await db().select().from(captureRuns)]);
    expect(everything).not.toContain("361339140387");
    expect(everything).not.toMatch(/Fatima|Consumer/i);
  });

  test("a second sweep never fetches it again; the user's later edits to the bill stay", async () => {
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    const [bill] = await billsOf();
    await db().update(bills).set({ expectedAmount: 123400, vendor: "My phone line" }).where(eq(bills.id, bill.id));
    const again = fakeClient([await ptclNotice()]);
    await runCaptureSweep(db(), again, userId);
    expect(again.getMessage).not.toHaveBeenCalled();
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "My phone line", expectedAmount: 123400 })]);
  });

  test("re-reading the same email (a backfill pass over it) applies nothing a second time", async () => {
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    const [bill] = await billsOf();
    await db().update(bills).set({ expectedAmount: 123400 }).where(eq(bills.id, bill.id));
    const client = fakeClient([await ptclNotice()]);
    await runBackfill(db(), client, userId);
    expect(client.getMessage).toHaveBeenCalledTimes(1);          // backfill does fetch it ...
    expect((await billsOf())[0].expectedAmount).toBe(123400);      // ... but it is already applied
    expect(await billsOf()).toHaveLength(1);
  });

  test("an unreadable notice keeps a skip record with the reason and changes no bill", async () => {
    const odd = mail("odd", "You've got a new bill from PTCL 🧾", "Your bill from PTCL for Rs. 5,890 is ready.");
    await runCaptureSweep(db(), fakeClient([odd]), userId);
    expect(await billsOf()).toHaveLength(0);
    expect(await skipOf("odd")).toMatchObject({ reason: "bill_notice_unparsed:no_due_date" });
  });

  test("a due-tomorrow reminder confirms the bill from the notice: one bill, the reminder's amount, both emails recorded", async () => {
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    const reminder = mail("rem1", "Your PTCL bill is due tomorrow", "Your PTCL bill of Rs. 6,000 is due by 19-Nov-2026, tomorrow.", "2026-11-18T05:00:00Z");
    await runCaptureSweep(db(), fakeClient([reminder]), userId);
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "PTCL", expectedAmount: 600000, nextDueDate: "2026-11-19", source: "email" })]);
    expect((await skipOf("rem1")).reason).toBe("bill_notice_applied");
  });

  test("a notice matches the user's own bill by biller name and leaves its name and interval", async () => {
    await addBill({ vendor: "ptcl bill", expectedInterval: "every 3 months", nextDueDate: "2026-10-19", lastReminderSentForDueDate: "2026-10-19" });
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    expect(await billsOf()).toEqual([expect.objectContaining({
      vendor: "ptcl bill", expectedInterval: "every 3 months", nextDueDate: "2026-11-19", expectedAmount: 589000, source: "manual", lastReminderSentForDueDate: "2026-10-19",
    })]);
  });

  test("a notice for a date the user already paid past changes nothing", async () => {
    await addBill({ nextDueDate: "2026-12-19", expectedAmount: 500000 });
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    expect(await billsOf()).toEqual([expect.objectContaining({ nextDueDate: "2026-12-19", expectedAmount: 500000 })]);
    expect((await skipOf("notice1")).reason).toBe("bill_notice_applied");
  });

  test("notices in one sweep are applied oldest first whatever order Gmail lists them", async () => {
    const newest = newBill("b-new", "PTCL", "6,100", "2026-12-19", "2026-11-19T06:00:00Z");
    const oldest = newBill("b-old", "PTCL", "5,890", "2026-11-19", "2026-11-05T06:00:00Z");
    await runCaptureSweep(db(), fakeClient([newest, oldest]), userId);
    expect(await billsOf()).toEqual([expect.objectContaining({ nextDueDate: "2026-12-19", expectedAmount: 610000 })]);
  });

  test("two users get their own bills from the same kind of notice", async () => {
    const other = await seedUserAndSession(db());
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), userId);
    await runCaptureSweep(db(), fakeClient([await ptclNotice()]), other.userId);
    expect(await billsOf()).toHaveLength(1);
    expect(await billsOf(other.userId)).toHaveLength(1);
    expect((await skipOf("notice1", other.userId)).reason).toBe("bill_notice_applied");
  });
});

describe("a bill payment in capture marks the bill paid", () => {
  test("the spend is kept, and the bill moves to its next due date", async () => {
    await addBill({ nextDueDate: "2026-11-19" });
    await runCaptureSweep(db(), fakeClient([await ptclPayment()]), userId);
    expect(await txOf("pay1")).toMatchObject({ amount: -589000, vendorRaw: "PTCL bill", reviewStatus: "committed", date: "2026-11-17" });
    expect(await billsOf()).toEqual([expect.objectContaining({ nextDueDate: "2026-12-19", expectedAmount: 500000 })]);
  });

  test("only once per payment email: a weekly bill is not advanced again when the email is read again", async () => {
    await addBill({ expectedInterval: "weekly", nextDueDate: "2026-11-19" });
    await runCaptureSweep(db(), fakeClient([await ptclPayment()]), userId);
    expect((await billsOf())[0].nextDueDate).toBe("2026-11-26");
    const client = fakeClient([await ptclPayment()]);
    await runBackfill(db(), client, userId);
    expect(client.getMessage).toHaveBeenCalledTimes(1);
    expect((await billsOf())[0].nextDueDate).toBe("2026-11-26");
    expect(await db().select().from(transactions)).toHaveLength(1);
  });

  test("a payment more than 20 days from the bill's date is kept as a spend and leaves the bill", async () => {
    await addBill({ nextDueDate: "2026-12-30" });
    await runCaptureSweep(db(), fakeClient([await ptclPayment()]), userId);
    expect(await txOf("pay1")).toBeTruthy();
    expect((await billsOf())[0].nextDueDate).toBe("2026-12-30");
  });

  test("with no bill for that biller nothing is created from a payment", async () => {
    await runCaptureSweep(db(), fakeClient([await ptclPayment()]), userId);
    expect(await txOf("pay1")).toBeTruthy();
    expect(await billsOf()).toHaveLength(0);
  });

  test("another user's bill is never marked paid by this user's payment", async () => {
    const other = await seedUserAndSession(db());
    await addBill({ nextDueDate: "2026-11-19" }, other.userId);
    await addBill({ nextDueDate: "2026-11-19" });
    await runCaptureSweep(db(), fakeClient([await ptclPayment()]), userId);
    expect((await billsOf(other.userId))[0].nextDueDate).toBe("2026-11-19");
    expect((await billsOf())[0].nextDueDate).toBe("2026-12-19");
  });

  test("a notice and its payment in the same sweep: the bill is created, then paid", async () => {
    await runCaptureSweep(db(), fakeClient([await ptclPayment(), await ptclNotice()]), userId);
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "PTCL", nextDueDate: "2026-12-19", source: "email" })]);
    expect(await db().select().from(transactions)).toHaveLength(1);
  });

  test("a payment that is only readable on a later re-read marks the bill paid then, once", async () => {
    await addBill({ expectedInterval: "weekly", nextDueDate: "2026-11-19" });
    const paymentMail = await ptclPayment("pay-late");
    await db().insert(transactions).values({
      userId, amount: 0, date: "2026-11-11", vendorRaw: OLD_FROM, vendorNormalized: normalize(OLD_FROM), category: "Uncategorized", source: "gmail_email",
      reviewStatus: "pending_review", gmailMessageId: "pay-late", logoFileId: "",
      provenance: JSON.stringify({ gmailMessageId: "pay-late", threadId: "t", receivedAt: "2026-11-10T20:30:00.000Z", parserVersion: 2, quarantineReason: "Unrecognised email layout.", subject: "You paid your PTCL bill", bodyExcerpt: "x" }),
    });
    const client = fakeClient([paymentMail]);
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ committed: 1 });
    expect(await txOf("pay-late")).toMatchObject({ reviewStatus: "committed", amount: -589000, vendorRaw: "PTCL bill" });
    expect((await billsOf())[0].nextDueDate).toBe("2026-11-26");
    await runPendingReread(db(), client, userId, 20);
    expect((await billsOf())[0].nextDueDate).toBe("2026-11-26");
  });
});

const legacy = (id: string, owner = userId, reason = "bill_notice") =>
  db().insert(captureSkippedMessages).values({ userId: owner, gmailMessageId: id, reason, subject: "You've got a new bill from PTCL", subjectKey: "you've got a new bill from ptcl", seenAt: "2026-11-06T00:00:00.000Z" });
const ID_OLD = "1a00000000000001", ID_MID = "1a00000000000002", ID_NEW = "1a00000000000003";

describe("catching up on notices skipped before they could be read", () => {
  test("newest are fetched first, applied oldest to newest (the latest notice wins), and marked so they are never fetched again", async () => {
    for (const id of [ID_OLD, ID_NEW, ID_MID]) await legacy(id);
    const client = fakeClient([
      newBill(ID_OLD, "PTCL", "5,000", "2026-10-19", "2026-10-05T06:00:00Z"),
      newBill(ID_MID, "PTCL", "5,500", "2026-11-19", "2026-11-05T06:00:00Z"),
      newBill(ID_NEW, "PTCL", "6,100", "2026-12-19", "2026-11-19T06:00:00Z"),
    ]);
    const result = await runBillNoticeCatchUp(db(), client, userId, 20);
    expect(result).toMatchObject({ checked: 3, applied: 3, unparsed: 0, fetches: 3, stopped: false });
    expect(fetched(client)).toEqual([ID_NEW, ID_MID, ID_OLD]);
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "PTCL", nextDueDate: "2026-12-19", expectedAmount: 610000, source: "email", logoFileId: LOGO })]);
    for (const id of [ID_OLD, ID_MID, ID_NEW]) expect((await skipOf(id)).reason).toBe("bill_notice_applied");

    const again = fakeClient([]);
    await runBillNoticeCatchUp(db(), again, userId, 20);
    expect(again.getMessage).not.toHaveBeenCalled();
  });

  test("the redacted PTCL notice that was skipped is picked up (a bill appears, no transaction does)", async () => {
    await legacy("notice1");
    await runBillNoticeCatchUp(db(), fakeClient([await ptclNotice()]), userId, 20);
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "PTCL", expectedAmount: 589000, nextDueDate: "2026-11-19", source: "email" })]);
    expect(await db().select().from(transactions)).toHaveLength(0);
  });

  test("an unreadable one, a gone one and a mail that is no bill notice are labelled once and never retried", async () => {
    await legacy("odd"); await legacy("gone"); await legacy("spoof");
    const client = fakeClient([
      mail("odd", "You've got a new bill from PTCL", "no numbers here"),
      { ...newBill("spoof", "PTCL", "5,890", "2026-11-19"), from: "Evil <a@evil.io>" },
    ], { gone: new GmailApiError(404, "unknown", "gone") });
    expect(await runBillNoticeCatchUp(db(), client, userId, 20)).toMatchObject({ checked: 2, unparsed: 2, notFound: 1, applied: 0, stopped: false });
    expect((await skipOf("odd")).reason).toBe("bill_notice_unparsed:no_amount");
    expect((await skipOf("gone")).reason).toBe("bill_notice_unparsed:message_not_found");
    expect((await skipOf("spoof")).reason).toBe("bill_notice_unparsed:not_a_bill_notice");
    expect(await billsOf()).toHaveLength(0);
    const again = fakeClient([]);
    await runBillNoticeCatchUp(db(), again, userId, 20);
    expect(again.getMessage).not.toHaveBeenCalled();
  });

  test("a Gmail error stops the run: what was read before it is applied, the failing one is left to retry", async () => {
    for (const id of [ID_OLD, ID_MID, ID_NEW]) await legacy(id);
    const client = fakeClient([newBill(ID_NEW, "PTCL", "6,100", "2026-12-19", "2026-11-19T06:00:00Z"), newBill(ID_OLD, "PTCL", "5,000", "2026-10-19", "2026-10-05T06:00:00Z")],
      { [ID_MID]: new GmailApiError(503, "google_unavailable", "down") });
    const result = await runBillNoticeCatchUp(db(), client, userId, 20);
    expect(result).toMatchObject({ checked: 1, applied: 1, stopped: true, fetches: 2 });
    expect((await skipOf(ID_NEW)).reason).toBe("bill_notice_applied");
    expect((await skipOf(ID_MID)).reason).toBe("bill_notice");
    expect((await skipOf(ID_OLD)).reason).toBe("bill_notice");      // never reached
    expect((await billsOf())[0]).toMatchObject({ nextDueDate: "2026-12-19" });
  });

  test("only this user's skip records are read, and only their bills change", async () => {
    const other = await seedUserAndSession(db());
    await legacy(ID_NEW, other.userId);
    const theirs = await addBill({ nextDueDate: "2026-11-19" }, other.userId);
    await legacy(ID_OLD);
    const client = fakeClient([newBill(ID_OLD, "PTCL", "5,000", "2026-10-19", "2026-10-05T06:00:00Z"), newBill(ID_NEW, "PTCL", "6,100", "2026-12-19")]);
    await runBillNoticeCatchUp(db(), client, userId, 20);
    expect(fetched(client)).toEqual([ID_OLD]);
    expect((await skipOf(ID_NEW, other.userId)).reason).toBe("bill_notice");
    expect(await billsOf(other.userId)).toEqual([theirs]);
    expect(await billsOf()).toHaveLength(1);
  });

  test("a notice too old to create a bill is still marked applied", async () => {
    await legacy("ancient");
    await runBillNoticeCatchUp(db(), fakeClient([newBill("ancient", "PTCL", "5,000", "2026-08-19", "2026-08-05T06:00:00Z")]), userId, 20);
    expect(await billsOf()).toHaveLength(0);
    expect((await skipOf("ancient")).reason).toBe("bill_notice_applied");
  });
});

describe("the fetch budget is shared: re-read, then notices, then logos; never more than what is left", () => {
  const seedNotices = async (n: number) => {
    const messages: GmailMessage[] = [];
    for (let i = 0; i < n; i++) {
      const id = `1a${String(i).padStart(14, "0")}`;
      await legacy(id);
      messages.push(newBill(id, `Biller${i}`, "1,000", "2026-11-25", "2026-11-10T06:00:00Z"));
    }
    return messages;
  };
  const seedNoLogo = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await db().insert(transactions).values({ userId, amount: -100, date: `2026-09-${String(1 + i).padStart(2, "0")}`, vendorRaw: "V", vendorNormalized: "v", category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: `c${i}`, logoFileId: null });
    }
  };
  const withOthers = (notices: GmailMessage[]) => {
    const client = fakeClient(notices);
    client.getMessage.mockImplementation(async (id: string) => notices.find((m) => m.id === id) ?? { ...mail(id, "Newsletter", ""), from: "x@example.com", logoFileId: LOGO });
    return client;
  };

  test("notices take up to 10, the logo pass gets what is left", async () => {
    const notices = await seedNotices(12);
    await seedNoLogo(15);
    const client = withOthers(notices);
    const { notices: result } = await runPostSweepCatchUp(db(), client, userId, 20);
    expect(result).toMatchObject({ checked: 10, applied: 10, fetches: 10 });
    expect(fetched(client).filter((i) => i.startsWith("1a"))).toHaveLength(10);
    expect(fetched(client).filter((i) => i.startsWith("c"))).toHaveLength(10);
    expect(client.getMessage).toHaveBeenCalledTimes(20);
  });

  test("a small budget goes to notices first; the logo pass may get nothing", async () => {
    const notices = await seedNotices(8);
    await seedNoLogo(5);
    const client = withOthers(notices);
    await runPostSweepCatchUp(db(), client, userId, 5);
    expect(client.getMessage).toHaveBeenCalledTimes(5);
    expect(fetched(client).every((i) => i.startsWith("1a"))).toBe(true);
  });

  test("the re-read is spent first, notices next, logos last, summing to the budget", async () => {
    for (let i = 0; i < 2; i++) {
      await db().insert(transactions).values({
        userId, amount: 0, date: "2026-11-11", vendorRaw: OLD_FROM, vendorNormalized: normalize(OLD_FROM), category: "Uncategorized", source: "gmail_email",
        reviewStatus: "pending_review", gmailMessageId: `p${i}`, logoFileId: "",
        provenance: JSON.stringify({ gmailMessageId: `p${i}`, threadId: "t", receivedAt: "2026-11-10T20:30:00.000Z", parserVersion: 2, quarantineReason: "x", subject: "s", bodyExcerpt: "x" }),
      });
    }
    const notices = await seedNotices(4);
    await seedNoLogo(10);
    const client = withOthers(notices);
    await runPostSweepCatchUp(db(), client, userId, 8);
    const calls = fetched(client);
    expect(calls).toHaveLength(8);
    expect(calls.filter((i) => i.startsWith("p"))).toHaveLength(2);
    expect(calls.filter((i) => i.startsWith("1a"))).toHaveLength(4);
    expect(calls.filter((i) => i.startsWith("c"))).toHaveLength(2);
  });

  test("a Gmail error in the notice pass skips the logo pass; a spent budget fetches nothing", async () => {
    const notices = await seedNotices(2);
    await seedNoLogo(3);
    const failing = withOthers(notices);
    failing.getMessage.mockImplementation(async (id: string) => { if (id.startsWith("1a")) throw new GmailApiError(500, "google_unavailable", "down"); return { ...mail(id, "n", ""), logoFileId: LOGO }; });
    const { notices: result } = await runPostSweepCatchUp(db(), failing, userId, 20);
    expect(result.stopped).toBe(true);
    expect(fetched(failing).some((i) => i.startsWith("c"))).toBe(false);

    const idle = withOthers(notices);
    await runPostSweepCatchUp(db(), idle, userId, 0);
    expect(idle.getMessage).not.toHaveBeenCalled();
  });

  test("the scheduler does it after a clean sweep, inside the capture run", async () => {
    await db().insert(captureRuns).values({ userId, runStatus: "success", backfillCompletedAt: new Date().toISOString() });
    await legacy("notice1");
    const client = fakeClient([await ptclNotice()]);
    client.listMessages.mockResolvedValue({ messages: [] });
    await runCaptureScheduler(db(), client, { async send() {} }, userId);
    expect(await billsOf()).toEqual([expect.objectContaining({ vendor: "PTCL", source: "email", nextDueDate: "2026-11-19" })]);
    expect((await skipOf("notice1")).reason).toBe("bill_notice_applied");
  });
});
