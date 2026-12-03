import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { bills, transactions } from "../src/db/schema";
import type { BillNotice } from "../src/adapters/parseBillNotice";
import {
  PAID_WINDOW_DAYS, applyBillEvents, billKey, intervalForBiller, matchTier, nextAfterPay, type BillEvent,
} from "../src/services/billNotices";
import { billsRoutes } from "../src/routes/bills";
import { seedUserAndSession } from "./helpers/authedRequest";

// Notices and payments against the Bills table: matching, create vs update, no backwards move,
// oldest-first ordering, "mark paid" and its window.

const db = () => drizzle(env.DB);
const TODAY = "2026-11-10";
const LOGO = "UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png";
let userId: number;
beforeEach(async () => { ({ userId } = await seedUserAndSession(db())); });

const at = (iso: string) => Date.parse(`${iso}T08:00:00Z`);
const notice = (over: Partial<BillNotice> & { id?: string; on?: string } = {}): BillEvent => {
  const { id, on, ...rest } = over;
  return {
    type: "notice", messageId: id ?? "n1", receivedMs: at(on ?? "2026-11-05"),
    notice: { biller: "PTCL", amountCents: 589000, dueDate: "2026-11-19", logoFileId: LOGO, receivedMs: at(on ?? "2026-11-05"), reminder: false, ...rest },
  };
};
const paid = (over: { id?: string; vendor?: string; date?: string } = {}): BillEvent =>
  ({ type: "paid", messageId: over.id ?? "p1", receivedMs: at(over.date ?? "2026-11-17"), vendor: over.vendor ?? "PTCL bill", date: over.date ?? "2026-11-17" });
async function addBill(over: Partial<typeof bills.$inferInsert> = {}, owner = userId) {
  const [row] = await db().insert(bills).values({ userId: owner, vendor: "PTCL", expectedAmount: 500000, expectedInterval: "monthly", nextDueDate: "2026-10-19", ...over }).returning();
  return row;
}
const allBills = async (owner = userId) => (await db().select().from(bills).where(eq(bills.userId, owner))).sort((a, b) => a.id - b.id);
const apply = (events: BillEvent[], owner = userId, today = TODAY) => applyBillEvents(db(), owner, events, today);

describe("which bill is this (the matching rule)", () => {
  test.each([
    ["PTCL", "PTCL"], ["ptcl", "PTCL"], ["  PTCL   bill ", "PTCL"], ["PTCL Bill", "ptcl"], ["Bill PTCL", "PTCL"], ["P.T.C.L", "PTCL bill"],
    ["Pakistan Telecommunication Company Limited", "PTCL"], ["Pakistan Telecommunications", "ptcl bill"],
    ["FBR", "Federal Board of Revenue"], ["1BILL", "1BILL Invoice/Voucher"], ["PITB Token Tax", "pitb  token tax bill"],
  ])("%s is the same bill as %s", (a, b) => { expect(matchTier(a, b)).toBe(2); });

  test("a name that continues the other's words is a weaker match; unrelated names never match", () => {
    expect(matchTier("PTCL", "PTCL Internet")).toBe(1);
    expect(matchTier("PTCL Internet bill", "PTCL")).toBe(1);
    expect(matchTier("PTCL", "PTCLX")).toBe(0);
    expect(matchTier("Jazz", "Jazz Postpaid")).toBe(1);
    expect(matchTier("PTCL", "K-Electric")).toBe(0);
    expect(matchTier("PITB Token Tax", "PITB Property Tax")).toBe(0);
    expect(matchTier("Netflix", "PTCL")).toBe(0);
    expect(matchTier("", "PTCL")).toBe(0);
    expect(matchTier("bill", "bill")).toBe(2);  // only noise words: the words are kept rather than reduced to nothing
    expect(matchTier("K-Electric", "KElectric")).toBe(2);
  });

  test("billKey drops the noise words and punctuation", () => {
    expect(billKey("PTCL bill")).toBe("ptcl");
    expect(billKey("1BILL Invoice/Voucher")).toBe("1bill");
    expect(billKey("K-Electric")).toBe("k electric");
  });

  test("tax and government billers repeat yearly, the rest monthly", () => {
    expect(intervalForBiller("PTCL")).toBe("monthly");
    expect(intervalForBiller("1BILL")).toBe("monthly");
    expect(intervalForBiller("PITB Token Tax")).toBe("yearly");
    expect(intervalForBiller("PITB Property Tax")).toBe("yearly");
    expect(intervalForBiller("Government of Punjab")).toBe("yearly");
    expect(intervalForBiller("FBR")).toBe("yearly");
  });
});

describe("a notice with no matching bill creates one", () => {
  test("name, amount, due date, monthly, source 'email', the logo; reminders start as for a manual bill", async () => {
    const plan = await apply([notice()]);
    expect(plan).toMatchObject({ created: 1, updated: 0, markedPaid: 0 });
    const [bill] = await allBills();
    expect(bill).toMatchObject({
      userId, vendor: "PTCL", expectedAmount: 589000, expectedInterval: "monthly", nextDueDate: "2026-11-19",
      source: "email", logoFileId: LOGO, lastReminderSentForDueDate: null,
    });
  });

  test("a tax bill starts yearly", async () => {
    await apply([notice({ biller: "PITB Token Tax", amountCents: 350000, dueDate: "2027-06-30" })]);
    expect((await allBills())[0]).toMatchObject({ vendor: "PITB Token Tax", expectedInterval: "yearly", nextDueDate: "2027-06-30", source: "email" });
  });

  test("a notice with no logo creates a bill with none", async () => {
    await apply([notice({ logoFileId: null })]);
    expect((await allBills())[0].logoFileId).toBeNull();
  });

  test("a notice whose due date is more than 60 days old does not create a bill, but 60 days does", async () => {
    await apply([notice({ dueDate: "2026-09-10" })]);          // 61 days before TODAY
    expect(await allBills()).toHaveLength(0);
    await apply([notice({ dueDate: "2026-09-11" })]);          // 60 days
    expect(await allBills()).toHaveLength(1);
  });

  test("a payment to that biller already captured around the due date (after the notice arrived) starts the bill on the next cycle", async () => {
    await db().insert(transactions).values({
      userId, amount: -589000, date: "2026-11-17", vendorRaw: "PTCL bill", vendorNormalized: "ptcl bill", category: "Utilities", source: "gmail_email",
      reviewStatus: "committed", gmailMessageId: "pay1", provenance: JSON.stringify({ kind: "bill_paid" }),
    });
    await apply([notice()]);
    expect((await allBills())[0]).toMatchObject({ nextDueDate: "2026-12-19", expectedAmount: 589000, source: "email" });
  });

  test("a payment from before the notice, another biller's, another user's, or a non-bill spend does not count", async () => {
    const [other] = [await seedUserAndSession(db())];
    const base = { amount: -589000, category: "Utilities", source: "gmail_email", reviewStatus: "committed" as const };
    await db().insert(transactions).values([
      { ...base, userId, date: "2026-11-03", vendorRaw: "PTCL bill", vendorNormalized: "ptcl bill", gmailMessageId: "a", provenance: JSON.stringify({ kind: "bill_paid" }) },
      { ...base, userId, date: "2026-11-17", vendorRaw: "K-Electric bill", vendorNormalized: "k-electric bill", gmailMessageId: "b", provenance: JSON.stringify({ kind: "bill_paid" }) },
      { ...base, userId: other.userId, date: "2026-11-17", vendorRaw: "PTCL bill", vendorNormalized: "ptcl bill", gmailMessageId: "c", provenance: JSON.stringify({ kind: "bill_paid" }) },
      { ...base, userId, date: "2026-11-17", vendorRaw: "PTCL", vendorNormalized: "ptcl", gmailMessageId: "d", provenance: JSON.stringify({ kind: "spent" }) },
    ]);
    await apply([notice()]);
    expect((await allBills())[0].nextDueDate).toBe("2026-11-19");
  });
});

describe("a notice with a matching bill updates it", () => {
  test("next due date and amount move; the user's name, interval and reminder state stay; source stays manual", async () => {
    const mine = await addBill({ vendor: "PTCL bill", expectedInterval: "every 3 months", nextDueDate: "2026-10-19", lastReminderSentForDueDate: "2026-10-19" });
    const plan = await apply([notice({ biller: "PTCL", dueDate: "2026-11-19", amountCents: 612300 })]);
    expect(plan).toMatchObject({ created: 0, updated: 1 });
    expect(await allBills()).toEqual([{ ...mine, expectedAmount: 612300, nextDueDate: "2026-11-19", logoFileId: LOGO }]);
  });

  test("the same due date confirms the amount only", async () => {
    await addBill({ nextDueDate: "2026-11-19", expectedAmount: 500000, logoFileId: "UPLOAD_DIRECTORY/X/own.png" });
    await apply([notice({ amountCents: 589000 })]);
    expect((await allBills())[0]).toMatchObject({ nextDueDate: "2026-11-19", expectedAmount: 589000, logoFileId: "UPLOAD_DIRECTORY/X/own.png" });
  });

  test("never moves a due date backwards: a bill already past this cycle keeps its date AND its amount", async () => {
    await addBill({ nextDueDate: "2026-12-19", expectedAmount: 500000 });
    const plan = await apply([notice({ dueDate: "2026-11-19", amountCents: 589000 })]);
    expect(plan).toMatchObject({ created: 0, updated: 0 });
    expect((await allBills())[0]).toMatchObject({ nextDueDate: "2026-12-19", expectedAmount: 500000 });
    expect(await allBills()).toHaveLength(1);       // and no second bill is created for it
  });

  test("an old notice still updates an existing bill that is behind it (it is not 'stale' when a bill exists)", async () => {
    await addBill({ nextDueDate: "2026-08-19" });
    await apply([notice({ dueDate: "2026-09-19" })]);
    expect((await allBills())[0].nextDueDate).toBe("2026-09-19");
  });

  test("matches any spelling of the biller; an unrelated bill is left alone and the notice creates its own", async () => {
    const jazz = await addBill({ vendor: "Jazz", nextDueDate: "2026-11-19" });
    await addBill({ vendor: "  ptcl  BILL ", nextDueDate: "2026-10-19" });
    await apply([notice()]);
    const rows = await allBills();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(jazz);
    expect(rows[1]).toMatchObject({ vendor: "  ptcl  BILL ", nextDueDate: "2026-11-19", expectedAmount: 589000 });
  });

  test("a stricter name wins over a looser one, and a tie goes to the bill whose date is closest", async () => {
    await addBill({ vendor: "PTCL Internet", nextDueDate: "2026-11-19" });
    const exact = await addBill({ vendor: "PTCL", nextDueDate: "2026-10-01" });
    await apply([notice({ dueDate: "2026-11-19" })]);
    expect((await allBills()).map((b) => [b.vendor, b.nextDueDate])).toEqual([["PTCL Internet", "2026-11-19"], ["PTCL", "2026-11-19"]]);
    expect((await allBills())[1].id).toBe(exact.id);

    await db().delete(bills);
    const far = await addBill({ vendor: "PTCL Landline", nextDueDate: "2026-06-01" });
    const near = await addBill({ vendor: "PTCL Internet", nextDueDate: "2026-11-01" });
    await apply([notice({ dueDate: "2026-11-19", amountCents: 111100 })]);
    expect((await allBills()).map((b) => [b.id, b.nextDueDate, b.expectedAmount])).toEqual([[far.id, "2026-06-01", 500000], [near.id, "2026-11-19", 111100]]);
  });

  test("a bill that has no logo gets the notice's; one that has keeps its own", async () => {
    await addBill({ nextDueDate: "2026-11-19" });
    await apply([notice()]);
    expect((await allBills())[0].logoFileId).toBe(LOGO);
  });
});

describe("several notices at once: oldest first, the latest wins", () => {
  test("handed over newest first, they still end on the newest notice's date and amount, in one bill", async () => {
    await apply([
      notice({ id: "new", on: "2026-11-25", dueDate: "2026-12-19", amountCents: 610000 }),
      notice({ id: "old", on: "2026-11-05", dueDate: "2026-11-19", amountCents: 589000 }),
    ], userId, "2026-11-26");
    const rows = await allBills();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ nextDueDate: "2026-12-19", expectedAmount: 610000, source: "email" });
  });

  test("a due-tomorrow reminder confirms the notice's bill: no duplicate, the date and amount it shows win", async () => {
    await apply([notice({ id: "n", on: "2026-11-05", dueDate: "2026-11-19", amountCents: 589000 })]);
    const plan = await apply([notice({ id: "r", on: "2026-11-18", dueDate: "2026-11-19", amountCents: 601000, reminder: true })]);
    expect(plan).toMatchObject({ created: 0, updated: 1 });
    const rows = await allBills();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ nextDueDate: "2026-11-19", expectedAmount: 601000 });
  });

  test("billers do not interfere: each gets its own bill", async () => {
    await apply([notice({ id: "a" }), notice({ id: "b", biller: "1BILL", amountCents: 150000, dueDate: "2026-11-22", logoFileId: null })]);
    expect((await allBills()).map((b) => [b.vendor, b.nextDueDate]).sort()).toEqual([["1BILL", "2026-11-22"], ["PTCL", "2026-11-19"]]);
  });
});

describe("a bill payment marks the bill paid", () => {
  test("within the window the due date moves to the next one, like Mark as paid; amount, name and interval stay", async () => {
    const mine = await addBill({ nextDueDate: "2026-11-19" });
    const plan = await apply([paid({ date: "2026-11-17" })]);
    expect(plan).toMatchObject({ created: 0, markedPaid: 1 });
    expect(await allBills()).toEqual([{ ...mine, nextDueDate: "2026-12-19" }]);
  });

  test("the window is 20 days each way of the bill's current due date and no more", async () => {
    expect(PAID_WINDOW_DAYS).toBe(20);
    for (const [date, moved] of [["2026-10-30", true], ["2026-10-29", false], ["2026-12-09", true], ["2026-12-10", false]] as const) {
      await db().delete(bills);
      await addBill({ nextDueDate: "2026-11-19" });
      await apply([paid({ date })]);
      expect(`${date} ${(await allBills())[0].nextDueDate !== "2026-11-19"}`).toBe(`${date} ${moved}`);
    }
  });

  test("a bill that was paid very late jumps to the first date not before the payment, like the page does", async () => {
    await addBill({ expectedInterval: "weekly", nextDueDate: "2026-11-01" });
    await apply([paid({ date: "2026-11-15" })]);
    expect((await allBills())[0].nextDueDate).toBe("2026-11-15");
  });

  test("it follows the bill's own interval (weekly, yearly, every 3 months)", async () => {
    for (const [interval, next] of [["weekly", "2026-11-26"], ["yearly", "2027-11-19"], ["every 3 months", "2027-02-19"], ["every 2 weeks", "2026-12-03"]] as const) {
      await db().delete(bills);
      await addBill({ expectedInterval: interval, nextDueDate: "2026-11-19" });
      await apply([paid({ date: "2026-11-17" })]);
      expect([interval, (await allBills())[0].nextDueDate]).toEqual([interval, next]);
    }
  });

  test("an interval we cannot read is left alone (the page asks the user instead)", async () => {
    await addBill({ expectedInterval: "whenever it comes", nextDueDate: "2026-11-19" });
    expect(await apply([paid()])).toMatchObject({ markedPaid: 0 });
    expect((await allBills())[0].nextDueDate).toBe("2026-11-19");
  });

  test("no matching bill: nothing happens and no bill is created from a payment", async () => {
    await addBill({ vendor: "Netflix", nextDueDate: "2026-11-19" });
    await apply([paid()]);
    expect(await allBills()).toHaveLength(1);
    expect((await allBills())[0].nextDueDate).toBe("2026-11-19");
  });

  test("the bill is found by vendor spelling: 'PTCL bill', '1BILL', 'PITB Token Tax'", async () => {
    await addBill({ vendor: "1BILL", nextDueDate: "2026-11-19" });
    await addBill({ vendor: "PITB Token Tax", expectedInterval: "yearly", nextDueDate: "2026-11-19" });
    await apply([paid({ id: "a", vendor: "1BILL" }), paid({ id: "b", vendor: "PITB Token Tax" })]);
    expect((await allBills()).map((b) => b.nextDueDate)).toEqual(["2026-12-19", "2027-11-19"]);
  });

  test("applying the same payment again does nothing more (the date it paid for is now out of its window)", async () => {
    await addBill({ nextDueDate: "2026-11-19" });
    await apply([paid()]);
    await apply([paid()]);
    expect((await allBills())[0].nextDueDate).toBe("2026-12-19");
  });

  test("a notice and its payment in one go: oldest first, so the bill is created, then paid", async () => {
    await apply([paid({ date: "2026-11-17" }), notice({ on: "2026-11-05" })], userId, "2026-11-18");
    expect(await allBills()).toHaveLength(1);
    expect((await allBills())[0]).toMatchObject({ nextDueDate: "2026-12-19", source: "email" });
  });
});

describe("one user's mail never touches another user's bills", () => {
  test("a notice and a payment for user A leave user B's identical bill alone", async () => {
    const other = await seedUserAndSession(db());
    const mineA = await addBill({ nextDueDate: "2026-11-19" });
    const mineB = await addBill({ nextDueDate: "2026-11-19" }, other.userId);
    await apply([notice({ dueDate: "2026-12-19", amountCents: 700000 })]);
    await apply([paid({ date: "2026-12-18" })]);
    expect(await allBills(other.userId)).toEqual([mineB]);
    expect((await allBills())[0]).toMatchObject({ id: mineA.id, nextDueDate: "2027-01-19", expectedAmount: 700000 });
  });

  test("a notice for a user without that bill creates it for that user only", async () => {
    const other = await seedUserAndSession(db());
    await addBill({}, other.userId);
    await apply([notice()]);
    expect(await allBills()).toHaveLength(1);
    expect(await allBills(other.userId)).toHaveLength(1);
    expect((await allBills(other.userId))[0].source).toBe("manual");
  });
});

describe("nextAfterPay (the page's rule, ported)", () => {
  test("monthly clamps to the month end; yearly and unreadable intervals", () => {
    expect(nextAfterPay("monthly", "2026-01-31", "2026-01-30")).toBe("2026-02-28");
    expect(nextAfterPay("monthly", "2026-11-19", "2026-11-17")).toBe("2026-12-19");
    expect(nextAfterPay("yearly", "2026-11-19", "2026-11-17")).toBe("2027-11-19");
    expect(nextAfterPay("sometime", "2026-11-19", "2026-11-17")).toBeNull();
  });
});

describe("the bills table and API with the new columns", () => {
  test("migration 0015: source defaults to 'manual' for every existing and new row, logo_file_id is nullable", async () => {
    const info = (await env.DB.prepare("PRAGMA table_info(bills)").all<{ name: string; type: string; notnull: number; dflt_value: string | null }>()).results;
    expect(info.find((c) => c.name === "source")).toMatchObject({ type: "TEXT", notnull: 1, dflt_value: "'manual'" });
    expect(info.find((c) => c.name === "logo_file_id")).toMatchObject({ type: "TEXT", notnull: 0 });
    const row = await addBill();
    expect(row).toMatchObject({ source: "manual", logoFileId: null });
  });

  test("GET lists email-created bills with source and logo; a typed bill is 'manual'; POST cannot claim 'email'", async () => {
    const { cookie } = await seedUserAndSession(db());
    const { userId: owner, cookie: ownerCookie } = await seedUserAndSession(db());
    await apply([notice()], owner);
    const res = await billsRoutes.request("/", { headers: { Cookie: ownerCookie } }, env);
    expect(await res.json()).toEqual([expect.objectContaining({ vendor: "PTCL", source: "email", logoFileId: LOGO })]);

    const made = await billsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ vendor: "Netflix", expectedAmount: 150000, expectedInterval: "monthly", nextDueDate: "2026-11-25", source: "email", logoFileId: LOGO }) }, env);
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ vendor: "Netflix", source: "manual", logoFileId: null });
  });

  test("an email-created bill is edited and deleted like any other; a later notice for the same biller creates it again", async () => {
    const { userId: owner, cookie } = await seedUserAndSession(db());
    await apply([notice()], owner);
    const [bill] = await allBills(owner);
    const patched = await billsRoutes.request(`/${bill.id}`, { method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ expectedAmount: 123400, vendor: "Home phone" }) }, env);
    expect(await patched.json()).toMatchObject({ id: bill.id, vendor: "Home phone", expectedAmount: 123400, source: "email" });
    expect((await billsRoutes.request(`/${bill.id}`, { method: "DELETE", headers: { Cookie: cookie } }, env)).status).toBe(204);
    expect(await allBills(owner)).toHaveLength(0);
    await apply([notice({ id: "n2", dueDate: "2026-12-19" })], owner);
    expect((await allBills(owner))[0]).toMatchObject({ vendor: "PTCL", nextDueDate: "2026-12-19", source: "email" });
  });
});
