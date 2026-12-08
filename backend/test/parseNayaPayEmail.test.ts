import { describe, expect, test } from "vitest";
import { classifyNayaPaySubject, parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import { matchesNayaPayScope } from "../src/adapters/gmailAdapter";
import { NAYAPAY_QUERY } from "../src/adapters/gmailClient";
import { classifyByKeyword } from "../src/services/categorizationEngine";
import { cleanTransactionEmail, pkrFormatEmail, realWorldSpendEmail, emailKindFixtures } from "./fixtures/nayapayEmails";

describe("NayaPay receipt kinds", () => {
  for (const fixture of emailKindFixtures) {
    test(`parses ${fixture.email.id}`, () => {
      const { email, kind, ...expected } = fixture;
      expect(classifyNayaPaySubject(email.subject)).toBe(kind);
      expect(parseNayaPayEmail(email)).toEqual({ confidence: "high", kind, ...expected });
      expect(matchesNayaPayScope(email)).toBe(true);
      expect(matchesNayaPayScope({ ...email, subject: email.subject.toUpperCase() })).toBe(true);
      expect(matchesNayaPayScope({ ...email, from: "Other <hello@example.com>" })).toBe(false);
    });
  }
  test.each(["Account statement", "Welcome to NayaPay", "You received a coupon", "Your order shipped"])("rejects unrelated subject %s", subject => {
    expect(classifyNayaPaySubject(subject)).toBeNull();
    expect(matchesNayaPayScope({ ...cleanTransactionEmail, subject })).toBe(false);
    expect(parseNayaPayEmail({ ...cleanTransactionEmail, subject }).confidence).toBe("low");
  });
  test("query contains every scope phrase", () => {
    expect(NAYAPAY_QUERY).toBe('from:nayapay.com (subject:"You spent" OR subject:"You sent" OR subject:"You got" OR subject:"You subscribed" OR subject:"You topped up" OR subject:"You recharged" OR subject:"Cash withdrawal" OR subject:"reversed" OR subject:"Card Authorization" OR subject:"You paid" OR subject:"Refund for your transaction")');
  });
  test("preserves existing spends and PKR amounts", () => {
    expect(parseNayaPayEmail(cleanTransactionEmail)).toEqual({ confidence: "high", kind: "spent", direction: "out", amountCents: 125000, vendorRaw: "Starbucks", date: "2026-10-27" });
    expect(parseNayaPayEmail(pkrFormatEmail)).toMatchObject({ confidence: "high", direction: "out", amountCents: 50000, vendorRaw: "Daraz Online Store" });
    expect(parseNayaPayEmail(realWorldSpendEmail)).toEqual({ confidence: "high", kind: "spent", direction: "out", amountCents: 247100, vendorRaw: "KHAYABAN PHARMACYY Lahore PK", date: "2026-11-04", time: "19:26" });
    expect(parseNayaPayEmail({ ...realWorldSpendEmail, bodyText: realWorldSpendEmail.bodyText.replace("TRANSACTION DETAILS", "Please reply to this email. TRANSACTION DETAILS") })).toMatchObject({ vendorRaw: "KHAYABAN PHARMACYY Lahore PK" });
  });
  test.each(emailKindFixtures)("quarantines missing labels or excessive precision for $email.id", ({ email }) => {
    expect(parseNayaPayEmail({ ...email, bodyText: "Unexpected receipt layout Rs. 123" }).confidence).toBe("low");
    expect(parseNayaPayEmail({ ...email, bodyText: email.bodyText.replace(/Rs\. [\d,.]+/g, "Rs. 1250.555") }).confidence).toBe("low");
  });
  test("reversal requires an amount and destination in the body", () => {
    const email = emailKindFixtures[9].email;
    expect(parseNayaPayEmail({ ...email, bodyText: "Transaction failed, amount reversed!" }).confidence).not.toBe("high");
  });
  test("Karachi fallback crosses midnight; body date remains local without offset", () => {
    expect(parseNayaPayEmail({ ...cleanTransactionEmail, subject: "You spent Rs. 5", internalDate: String(Date.parse("2026-11-10T20:30:00Z")), bodyText: "You spent Rs. 5 at Shop." })).toMatchObject({ date: "2026-11-11" });
    expect(parseNayaPayEmail({ ...emailKindFixtures[0].email, bodyText: emailKindFixtures[0].email.bodyText.replace("03:41 PM", "11:59 PM") })).toMatchObject({ date: "2026-11-11" });
  });
  test("foreign spends use total/subject amount rather than transaction principal", () => {
    const email = { ...cleanTransactionEmail, internalDate: String(Date.parse("2026-11-11T19:00:00Z")), subject: "You spent Rs. 1,559.13 at OPENAI +14158799686 US", bodyText: "Your online transaction was successful OPENAI Online Transaction 11 Nov 2026, 11:55 PM AMOUNT DETAILS Transaction Amount Rs. 1400 Int. Transaction Fees Rs. 69.25 SST on Fees Rs. 89.88 Total Amount Rs. 1,559.13" };
    expect(parseNayaPayEmail(email)).toMatchObject({ confidence: "high", amountCents: 155913, direction: "out", vendorRaw: "OPENAI +14158799686 US" });
    expect(parseNayaPayEmail({ ...email, bodyText: email.bodyText.replace("1,559.13", "1,600") }).confidence).toBe("low");
  });
  test("product keyword defaults", () => {
    expect(classifyByKeyword("m-tag recharge")).toBe("Transport");
    expect(classifyByKeyword("zong mobile top-up")).toBe("Utilities");
    expect(classifyByKeyword("jazz mobile top-up")).toBe("Utilities");
  });
});

// Whitespace follows both flattened snippets and decoded multi-line bodies.
test("parses split labels and a multi-line reversal destination", () => {
  const incoming = emailKindFixtures[7].email;
  expect(parseNayaPayEmail({ ...incoming, bodyText: incoming.bodyText.replace("Amount Received", "Amount\nReceived") })).toMatchObject({ confidence: "high", direction: "in", amountCents: 196999 });
  const reversal = emailKindFixtures[9].email;
  expect(parseNayaPayEmail({ ...reversal, bodyText: reversal.bodyText.replace("MCB Islamic-0001", "MCB\nIslamic-0001") })).toMatchObject({ confidence: "high", vendorRaw: "Reversal: MCB Islamic-0001" });
});
test("malformed body date returns low confidence without throwing", () => {
  const email = emailKindFixtures[0].email;
  expect(parseNayaPayEmail({ ...email, bodyText: email.bodyText.replace("11 Nov 2026", "99 Nov 2026") }).confidence).toBe("low");
});
test.each(["online", "retail"])("preserves %s spend receipts", channel => {
  const email = emailKindFixtures[0].email;
  expect(parseNayaPayEmail({ ...email, bodyText: email.bodyText.replace("Your transaction", `Your ${channel} transaction`).replace("POS Transaction", `${channel} Transaction`) })).toMatchObject({ confidence: "high", amountCents: 30100, direction: "out" });
});
test("a reversal whose subject amount disagrees with the body is quarantined, not guessed", () => {
  const email = emailKindFixtures[9].email;
  expect(parseNayaPayEmail({ ...email, subject: "Transaction of Rs. 2,000 reversed" })).toMatchObject({ confidence: "low", reason: expect.stringContaining("disagree") });
});

test.each([
  ["Unsupported subject", "irrelevant", "Unrecognised email layout"],
  ["You spent Rs. 10.00 at Store", "No monetary fields", "No amount found"],
  ["You spent Rs. 10.00", "Amount Paid Rs. 10.00", "No vendor found"],
  ["You spent Rs. 10.00 at Store", "Amount Paid Rs. 10.00 on 2026-13-01", "not a real calendar date"],
  ["You spent Rs. 10.00 at Store", "Transaction Amount Rs. 9.00 Total Amount Rs. 11.00", "Ambiguous foreign transaction total"],
])("quarantine reason is plain and specific for %s", (subject, bodyText, reason) => {
  expect(parseNayaPayEmail({ id: "id", threadId: "thread", subject, bodyText, from: "no-reply@nayapay.com", internalDate: "1793491200000" })).toMatchObject({ confidence: "low", reason: expect.stringContaining(reason) });
});

describe("receipt time", () => {
  const at = (body: string) => parseNayaPayEmail({ ...cleanTransactionEmail, id: "m-time", subject: "You got Rs. 10,000 from Bank Alfalah-0797", internalDate: String(Date.parse("2026-12-04T16:07:34Z")), bodyText: `Incoming Fund Transfer Bank Alfalah-0797 ${body} | Rs. 10,000 | AMOUNT DETAILS Amount Received Rs. 10,000` });
  test.each([
    ["04 Dec 2026, 09:07 PM", "21:07"], ["04 Dec 2026, 12:05 AM", "00:05"], ["04 Dec 2026, 12:30 PM", "12:30"], ["04 Dec 2026, 9:07 AM", "09:07"],
  ])("%s reads as %s", (stamp, time) => {
    expect(at(stamp)).toMatchObject({ confidence: "high", date: "2026-12-04", time });
  });
  test("no clock on the receipt: no time (the receive time is used instead)", () => {
    expect(at("04 Dec 2026")).not.toHaveProperty("time");
  });
  test("an impossible clock is ignored, not guessed", () => {
    expect(at("04 Dec 2026, 13:07 PM")).not.toHaveProperty("time");
  });
});
