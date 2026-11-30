import { describe, expect, test } from "vitest";
import type { Bill } from "../../types/transaction";
import { buildHistory, intervalLabel, looksPaid, monthItems, nextAfterPay, occurrences, same, step, windowItems, type Ctx } from "./model";

const bill = (o: Partial<Bill> = {}): Bill => ({ id: 1, vendor: "K-Electric", expectedAmount: 800000, expectedInterval: "monthly", nextDueDate: "2026-12-11", lastReminderSentForDueDate: null, ...o });
const TODAY = "2026-12-08";
const ctx = (bills: Bill[] = [], rows: Parameters<typeof buildHistory>[1] = []): Ctx => ({ today: TODAY, marks: {}, history: buildHistory(bills, rows), ready: true });
const tx = (id: number, vendorRaw: string, rupees: number, date: string) => ({ id, amount: -rupees * 100, date, vendorRaw, vendorNormalized: vendorRaw.toLowerCase(), category: "Utilities", source: "gmail_email" as const, provenance: "{}", reviewStatus: "committed" as const, dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null });

describe("reading how often", () => {
  test("understands the usual phrases and refuses the rest", () => {
    expect(step("monthly")).toEqual({ m: 1 });
    expect(step("Every 3 months")).toEqual({ m: 3 });
    expect(step("quarterly")).toEqual({ m: 3 });
    expect(step("yearly")).toEqual({ m: 12 });
    expect(step("weekly")).toEqual({ d: 7 });
    expect(step("every 2 weeks")).toEqual({ d: 14 });
    expect(step("whenever the landlord asks")).toBeNull();
    expect(intervalLabel("whenever the landlord asks")).toBe("whenever the landlord asks");
    expect(intervalLabel("every 3 months")).toBe("Every 3 months");
  });
});

describe("what is due when", () => {
  test("a monthly bill repeats up to three months ahead and no further", () => {
    const dates = occurrences(bill(), "2026-12-01", "2027-12-31", TODAY).map((o) => o.date);
    expect(dates).toEqual(["2026-12-11", "2027-01-11", "2027-02-11", "2027-03-11"]);
  });
  test("a repeat on the 31st lands on the last day of a short month", () => {
    const dates = occurrences(bill({ nextDueDate: "2026-12-31" }), "2027-02-01", "2027-02-28", TODAY);
    expect(dates).toEqual([{ date: "2027-02-28", projected: true }]);
  });
  test("an old date is shown as past the date in the current month", () => {
    const items = monthItems([bill({ nextDueDate: "2026-11-24" })], 2026, 11, ctx());
    expect(items.map((i) => [i.date, i.kind, i.projected])).toEqual([["2026-11-24", "overdue", false], ["2026-12-24", "due", true]]);
  });
  test("the next 14 days start today and carry anything past its date at the top", () => {
    const bills = [bill({ id: 1, nextDueDate: "2026-12-21" }), bill({ id: 2, nextDueDate: "2026-12-22" }), bill({ id: 3, nextDueDate: "2026-12-05" })];
    const w = windowItems(bills, 14, ctx(bills));
    expect(w.map((i) => [i.bill.id, i.kind])).toEqual([[3, "overdue"], [1, "due"]]);
  });
});

describe("mark as paid and looks paid", () => {
  test("the next date follows the interval; a very late bill skips to one still ahead", () => {
    expect(nextAfterPay(bill(), TODAY)).toBe("2027-01-11");
    expect(nextAfterPay(bill({ nextDueDate: "2026-09-01" }), TODAY)).toBe("2027-01-01");
    expect(nextAfterPay(bill({ expectedInterval: "whenever" }), TODAY)).toBeNull();
  });
  test("a payment within 7 days of the date looks paid, with how far off the amount was", () => {
    const b = bill();
    const l = looksPaid(b, ctx([b], [tx(1, "K-Electric", 8412, "2026-12-04"), tx(2, "K-Electric", 7950, "2026-11-05")]));
    expect(l?.amount).toBe(841200);
    expect(l?.delta).toBe(41200);
  });
  test("a payment in the future, or too far from the date, does not", () => {
    const b = bill();
    expect(looksPaid(b, ctx([b], [tx(1, "K-Electric", 8000, "2026-12-09")]))).toBeNull();
    expect(looksPaid(b, ctx([b], [tx(1, "K-Electric", 8000, "2026-11-20")]))).toBeNull();
  });
  test("names match loosely but not wildly", () => {
    expect(same("Jazz Postpaid", "Jazz")).toBe(true);
    expect(same("Rent · Mr. Qureshi", "Mr. Qureshi rent")).toBe(true);
    expect(same("K-Electric", "Nayatel")).toBe(false);
  });
});
