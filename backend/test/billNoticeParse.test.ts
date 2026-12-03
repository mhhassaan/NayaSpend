import { describe, expect, test } from "vitest";
import { decideScope } from "../src/adapters/nayapayScope";
import type { GmailMessage } from "../src/adapters/gmailClient";
import { dateAtStart, parseBillNotice } from "../src/adapters/parseBillNotice";
import { classifyNayaPaySubject, parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import { loadRawEmail } from "./helpers/gmailRaw";

// Bill notices ("You've got a new bill from PTCL", "Your PTCL bill is due tomorrow"): biller, amount, due date and
// logo are read; nothing else in the body is ever copied out.

const RECEIVED = "2026-11-05T18:47:14Z";
const notice = (subject: string, bodyText: string, received = RECEIVED, logoFileId: string | null = null): GmailMessage =>
  ({ id: "n1", threadId: "t", subject, bodyText, from: "NayaPay <service@nayapay.com>", internalDate: String(Date.parse(received)), logoFileId });

const NEW_BILL = (biller: string, amount: string, due: string) =>
  `${biller} bill of Rs. ${amount} is here! Hi Test! Your bill from ${biller} for Rs. ${amount}, due by ${due}, is ready.\n${biller}\n${biller.toLowerCase()}@nayapay\nBILLING DETAILS\nConsumer Number\n361339140387\nConsumer Name\nFatima Test\nAmount\nRs. ${amount}\nDue Date\n${due}\nPay your bill`;

describe("the redacted PTCL notice, through the production path", () => {
  test("biller, amount, due date and the biller's logo are read; the consumer number and name are not in the result", async () => {
    const message = await loadRawEmail("ptcl-bill");
    expect(decideScope(message)).toMatchObject({ inScope: true, kind: "bill" });
    const result = parseBillNotice(message);
    expect(result).toEqual({
      ok: true,
      notice: { biller: "PTCL", amountCents: 589000, dueDate: "2026-11-19", logoFileId: message.logoFileId ?? null, receivedMs: 1793904434000, reminder: false },
    });
    expect(message.bodyText).toContain("361339140387");              // it is in the email ...
    const json = JSON.stringify(result);
    expect(json).not.toContain("361339140387");                      // ... and nowhere in what we keep
    expect(json).not.toMatch(/Fatima|Consumer/i);
  });

  test("the transaction parser still skips it (a notice is never a transaction)", async () => {
    expect(parseNayaPayEmail(await loadRawEmail("ptcl-bill"))).toMatchObject({ confidence: "skip", code: "bill_notice" });
  });
});

describe("amounts", () => {
  test.each([
    ["Rs. 5,890", 589000], ["Rs. 5,890.50", 589050], ["Rs 5890", 589000], ["PKR 5,890.5", 589050], ["Rs. 1,25,000", 12500000], ["Rs. 12", 1200],
  ])("%s", (text, cents) => {
    const result = parseBillNotice(notice("You've got a new bill from PTCL", `Your bill from PTCL for ${text}, due by 19-Nov-2026, is ready.`));
    expect(result).toMatchObject({ ok: true, notice: { amountCents: cents } });
  });

  test("more than two decimals, or zero, is unreadable (bad_amount); no amount at all is no_amount", () => {
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890.123, due by 19-Nov-2026."))).toMatchObject({ ok: false, code: "bad_amount" });
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 0, due by 19-Nov-2026."))).toMatchObject({ ok: false, code: "bad_amount" });
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL is ready, due by 19-Nov-2026."))).toMatchObject({ ok: false, code: "no_amount" });
  });

  test("the printed Amount and the amount in the sentence must agree: two different numbers are never guessed between", () => {
    const body = "Your bill from PTCL for Rs. 5,890, due by 19-Nov-2026, is ready.\nBILLING DETAILS\nAmount\nRs. 6,100\nDue Date\n19-Nov-2026";
    expect(parseBillNotice(notice("You've got a new bill from PTCL", body))).toMatchObject({ ok: false, code: "amount_mismatch" });
  });

  test("the table Amount alone is enough", () => {
    const body = "BILLING DETAILS\nAmount\nRs. 6,100\nDue Date\n19-Nov-2026";
    expect(parseBillNotice(notice("You've got a new bill from PTCL", body))).toMatchObject({ ok: true, notice: { amountCents: 610000, dueDate: "2026-11-19" } });
  });
});

describe("due dates", () => {
  test.each([
    ["19-Dec-2026", "2026-12-19"], ["19 Dec 2026", "2026-12-19"], ["19 December 2026", "2026-12-19"], ["19th Dec, 2026", "2026-12-19"],
    ["Dec 19, 2026", "2026-12-19"], ["December 19 2026", "2026-12-19"], ["2026-12-19", "2026-12-19"], ["19/12/2026", "2026-12-19"],
    ["19.12.2026", "2026-12-19"], ["12/19/2026", "2026-12-19"], ["05/12/2026", "2026-12-05"], ["19-Dec-26", "2026-12-19"], ["1-Jan-2027", "2027-01-01"],
  ])("%s", (text, expected) => {
    expect(dateAtStart(text)).toBe(expected);
    const result = parseBillNotice(notice("You've got a new bill from PTCL", `Your bill from PTCL for Rs. 5,890, due by ${text}, is ready.`));
    expect(result).toMatchObject({ ok: true, notice: { dueDate: expected } });
  });

  test("an impossible date is not a date; a missing one is no_due_date", () => {
    expect(dateAtStart("31-Feb-2026")).toBeNull();
    expect(dateAtStart("tomorrow")).toBeNull();
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890 is ready."))).toMatchObject({ ok: false, code: "no_due_date" });
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890, due by 31-Feb-2026, is ready."))).toMatchObject({ ok: false, code: "no_due_date" });
  });

  test("a date that is not the due date (a billing month, the receive date) is never used", () => {
    const body = "Your bill from PTCL for Rs. 5,890 is ready. Billing month Oct 2026. Issued on 05-Nov-2026.";
    expect(parseBillNotice(notice("You've got a new bill from PTCL", body))).toMatchObject({ ok: false, code: "no_due_date" });
  });

  test("two different printed due dates are never guessed between", () => {
    const body = "Your bill from PTCL for Rs. 5,890, due by 19-Nov-2026, is ready.\nDue Date\n20-Nov-2026";
    expect(parseBillNotice(notice("You've got a new bill from PTCL", body))).toMatchObject({ ok: false, code: "due_date_mismatch" });
  });

  test("a due date far from the receive date is implausible", () => {
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890, due by 19-Nov-2029."))).toMatchObject({ ok: false, code: "due_date_out_of_range" });
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890, due by 19-Nov-2025."))).toMatchObject({ ok: false, code: "due_date_out_of_range" });
    // an annual tax announced months ahead, and a bill whose date just passed, are fine
    expect(parseBillNotice(notice("You've got a new bill from PITB Token Tax", "Your bill from PITB Token Tax for Rs. 3,500, due by 30-Jun-2027."))).toMatchObject({ ok: true });
    expect(parseBillNotice(notice("You've got a new bill from PTCL", "Your bill from PTCL for Rs. 5,890, due by 25-Oct-2026."))).toMatchObject({ ok: true });
  });
});

describe("billers", () => {
  test.each([
    ["You've got a new bill from PTCL 🧾", "PTCL"],
    ["You've got a new bill from 1BILL Invoice/Voucher 🧾", "1BILL"],
    ["You've got a new bill from PITB Property Tax 🧾", "PITB Property Tax"],
    ["You've got a new bill from Federal Board of Revenue 🧾", "FBR"],
    ["You've got a new bill from  Government   of Punjab", "Government of Punjab"],
  ])("%s", (subject, biller) => {
    expect(parseBillNotice(notice(subject, "Your bill for Rs. 5,890, due by 19-Nov-2026, is ready."))).toMatchObject({ ok: true, notice: { biller } });
  });

  test("with a generic subject the biller comes from the sentence, the heading or the payee block", () => {
    expect(parseBillNotice(notice("New Bill Available", "Your bill from SNGPL for Rs. 4,000, due by 19-Nov-2026, is ready."))).toMatchObject({ ok: true, notice: { biller: "SNGPL" } });
    expect(parseBillNotice(notice("New Bill Available", "LESCO bill of Rs. 4,000 is here!\nAmount\nRs. 4,000\nDue Date\n19-Nov-2026"))).toMatchObject({ ok: true, notice: { biller: "LESCO" } });
    expect(parseBillNotice(notice("New Bill Available", "Hi!\nKWSC\nkwsc@nayapay\nBILLING DETAILS\nAmount\nRs. 4,000\nDue Date\n19-Nov-2026"))).toMatchObject({ ok: true, notice: { biller: "KWSC" } });
  });

  test("no biller anywhere is no_biller", () => {
    expect(parseBillNotice(notice("New Bill Available", "Amount\nRs. 4,000\nDue Date\n19-Nov-2026"))).toMatchObject({ ok: false, code: "no_biller" });
  });

  test("a logo that is not a strict NayaPay fileId is dropped", () => {
    expect(parseBillNotice(notice("You've got a new bill from PTCL", NEW_BILL("PTCL", "5,890", "19-Nov-2026"), RECEIVED, "https://evil.example/x.png"))).toMatchObject({ ok: true, notice: { logoFileId: null } });
    const good = "UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png";
    expect(parseBillNotice(notice("You've got a new bill from PTCL", NEW_BILL("PTCL", "5,890", "19-Nov-2026"), RECEIVED, good))).toMatchObject({ ok: true, notice: { logoFileId: good } });
  });
});

describe("due-tomorrow reminders", () => {
  test.each(["Your PTCL bill is due tomorrow", "Your 1BILL bill is due tomorrow ⏰", "Bill Due Tomorrow"])("%s is the bill kind and in scope", (subject) => {
    expect(classifyNayaPaySubject(subject)).toBe("bill");
    expect(decideScope(notice(subject, ""))).toEqual({ inScope: true, kind: "bill" });
  });

  test("a spend whose merchant name looks like a reminder is still a spend", () => {
    expect(classifyNayaPaySubject("You spent Rs. 500 at Bill Due Cafe")).toBe("spent");
    expect(classifyNayaPaySubject("You paid your PTCL bill for the month")).toBe("bill_paid");
  });

  test("with a printed date it is read like a notice, and flagged as a reminder", () => {
    const body = "Your PTCL bill of Rs. 5,890 is due by 19-Nov-2026, which is tomorrow. Pay now.";
    expect(parseBillNotice(notice("Your PTCL bill is due tomorrow", body, "2026-11-18T05:00:00Z"))).toEqual({
      ok: true, notice: { biller: "PTCL", amountCents: 589000, dueDate: "2026-11-19", logoFileId: null, receivedMs: Date.parse("2026-11-18T05:00:00Z"), reminder: true },
    });
  });

  test("without a printed date, 'due tomorrow' is the day after it was received (Karachi calendar)", () => {
    const body = "PTCL bill of Rs. 5,890 is due tomorrow.";
    expect(parseBillNotice(notice("Bill Due Tomorrow", body, "2026-11-18T05:00:00Z"))).toMatchObject({ ok: true, notice: { biller: "PTCL", dueDate: "2026-11-19", reminder: true } });
    // 20:30 UTC on the 18th is already the 19th in Karachi: tomorrow is the 20th
    expect(parseBillNotice(notice("Bill Due Tomorrow", body, "2026-11-18T20:30:00Z"))).toMatchObject({ ok: true, notice: { dueDate: "2026-11-20" } });
  });

  test("a reminder with no amount cannot confirm anything", () => {
    expect(parseBillNotice(notice("Your PTCL bill is due tomorrow", "Pay your PTCL bill today.", "2026-11-18T05:00:00Z"))).toMatchObject({ ok: false, code: "no_amount" });
  });
});
