import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { transactions } from "../src/db/schema";
import { runBackfill, runCaptureSweep } from "../src/adapters/gmailAdapter";
import { NAYAPAY_QUERY, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";
import { decideScope } from "../src/adapters/nayapayScope";
import { classifyNayaPaySubject, defaultCategoryFor, parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import { correctCategory } from "../src/services/categorizationEngine";
import { emailKindFixtures } from "./fixtures/nayapayEmails";
import { seedUserAndSession } from "./helpers/authedRequest";

const db = () => drizzle(env.DB);
let userId: number;
beforeEach(async () => { ({ userId } = await seedUserAndSession(db())); });

const fixture = (id: string) => emailKindFixtures.find((f) => f.email.id === id)!.email;
const mail = (subject: string, bodyText: string, received = "2026-11-17T06:03:03Z", id = "m1"): GmailMessage =>
  ({ id, threadId: `t-${id}`, subject, bodyText, from: "NayaPay <service@nayapay.com>", internalDate: String(Date.parse(received)) });

const billBody = (biller: string, total: string, extraRows = "") =>
  `Bill Paid ${biller} ${biller.toLowerCase().replace(/\W/g, "")}@nayapay 17 Nov 2026, 11:03 AM - Rs. ${total} AMOUNT DETAILS Amount Paid Rs. ${total} Service Fee (Incl. Tax) Rs. 0 Total Amount Rs. ${total} ${extraRows}TRANSACTION DETAILS Transaction ID 65f0a1b2c3d4e5f607182931`;

describe("bill paid subjects and scope", () => {
  test.each([
    "You paid your PTCL bill for the month ✅",
    "You paid your 1BILL Invoice/Voucher bill for the month ✅",
    "You paid your PITB Property Tax bill for the month ✅",
    "You paid your PITB Token Tax bill for the month ✅",
    "You paid your Government of Punjab bill for the month ✅",
    "You paid your Federal Board of Revenue bill for the month ✅",
    "You paid a traffic challan of Rs. 2,015",
  ])("%s is the bill_paid kind and in scope", (subject) => {
    expect(classifyNayaPaySubject(subject)).toBe("bill_paid");
    expect(decideScope({ ...mail(subject, ""), authenticationResults: undefined })).toEqual({ inScope: true, kind: "bill_paid" });
  });

  test("the refund subject is the refund kind and in scope", () => {
    expect(classifyNayaPaySubject("Refund for your transaction at ALFA PAYMENT GATEWAY")).toBe("refund");
    expect(decideScope(mail("Refund for your transaction at ALFA PAYMENT GATEWAY", ""))).toEqual({ inScope: true, kind: "refund" });
  });

  test("biller and merchant names that hold keywords cannot turn them into other kinds", () => {
    expect(classifyNayaPaySubject("You paid your Reversed Failed Co bill for the month")).toBe("bill_paid");
    expect(classifyNayaPaySubject("Refund for your transaction at FAILED REVERSED NEW BILL SHOP")).toBe("refund");
  });

  test.each(["You paid Rs. 500 to Ali Iqbal", "You paid your rent", "You paid a fine of Rs. 500", "Refund policy update", "Your refund for the transaction"])(
    "%s is not a supported subject", (subject) => { expect(classifyNayaPaySubject(subject)).toBeNull(); });

  test("the Gmail query lists both new subjects (backfill) and the scope rule accepts them (sweep)", () => {
    expect(NAYAPAY_QUERY).toContain('subject:"You paid"');
    expect(NAYAPAY_QUERY).toContain('subject:"Refund for your transaction"');
  });

  test("a forged sender is still refused for the new subjects", () => {
    expect(decideScope({ ...mail("You paid your PTCL bill for the month", ""), from: "x <a@evil.io>" })).toEqual({ inScope: false, reason: "sender_not_nayapay" });
  });
});

describe("bill paid parsing", () => {
  test.each([
    ["PTCL", "PTCL bill", "Utilities"],
    ["Sui Northern Gas Pipelines", "Sui Northern Gas Pipelines bill", "Utilities"],
    ["1BILL Invoice/Voucher", "1BILL", "Utilities"],
    ["PITB Property Tax", "PITB Property Tax", "Uncategorized"],
    ["PITB Token Tax", "PITB Token Tax", "Transport"],
    ["Government of Punjab", "Government of Punjab", "Uncategorized"],
    ["Federal Board of Revenue", "FBR", "Uncategorized"],
  ])("biller %s becomes vendor %s, category %s, money out", (biller, vendor, category) => {
    const parsed = parseNayaPayEmail(mail(`You paid your ${biller} bill for the month ✅`, billBody(biller, "5,890")));
    expect(parsed).toEqual({ confidence: "high", kind: "bill_paid", direction: "out", amountCents: 589000, vendorRaw: vendor, date: "2026-11-17", time: "11:03" });
    if (parsed.confidence === "high") expect(defaultCategoryFor(parsed)).toBe(category);
  });

  test("the receipt timestamp is the date, not the day the mail arrived", () => {
    const parsed = parseNayaPayEmail(mail("You paid your PTCL bill for the month", billBody("PTCL", "5,890"), "2026-11-19T06:03:03Z"));
    expect(parsed).toMatchObject({ confidence: "high", date: "2026-11-17" });
  });

  test("the total includes the service fee: Amount Paid 1,000 + fee 25 = 1,025", () => {
    expect(parseNayaPayEmail(fixture("bill-fee"))).toMatchObject({ confidence: "high", amountCents: 102500, vendorRaw: "Sui Northern Gas Pipelines bill" });
  });

  test("a total that is not the amount plus the fee, with nothing to settle it, is a review", () => {
    const body = "Bill Paid PTCL 17 Nov 2026, 11:03 AM AMOUNT DETAILS Amount Paid Rs. 1,000 Service Fee (Incl. Tax) Rs. 25 Total Amount Rs. 1,100";
    expect(parseNayaPayEmail(mail("You paid your PTCL bill for the month", body))).toMatchObject({ confidence: "low", reason: expect.stringContaining("disagree") });
  });

  test("a bill email without any money is not a receipt", () => {
    expect(parseNayaPayEmail(mail("You paid your PTCL bill for the month", "Bill Paid PTCL 17 Nov 2026, 11:03 AM"))).toMatchObject({ confidence: "skip", code: "no_money_token" });
  });

  test("a bill email with money but no amount labels is a review", () => {
    expect(parseNayaPayEmail(mail("You paid your PTCL bill for the month", "Thanks, Rs. 5,890 received 17 Nov 2026, 11:03 AM"))).toMatchObject({ confidence: "low" });
  });
});

describe("traffic challan parsing", () => {
  test("the Transaction Amount label and Total Amount give the amount; the vendor is Traffic challan; category Transport", () => {
    const parsed = parseNayaPayEmail(fixture("challan"));
    expect(parsed).toEqual({ confidence: "high", kind: "bill_paid", direction: "out", amountCents: 201500, vendorRaw: "Traffic challan", date: "2026-08-05", time: "14:00" });
    if (parsed.confidence === "high") expect(defaultCategoryFor(parsed)).toBe("Transport");
  });

  test("Transaction Amount alone (no total row) is enough when the subject agrees", () => {
    const body = "Traffic Challan 05 Aug 2026, 02:00 PM - Rs. 2,015 AMOUNT DETAILS Transaction Amount Rs. 2,015 Service Fee (Incl. Tax) Rs. 0";
    expect(parseNayaPayEmail(mail("You paid a traffic challan of Rs. 2,015", body, "2026-08-05T09:00:07Z"))).toMatchObject({ confidence: "high", amountCents: 201500 });
  });

  test("a subject amount that differs from the receipt total is a review that names the cause", () => {
    const body = "Traffic Challan 05 Aug 2026, 02:00 PM AMOUNT DETAILS Transaction Amount Rs. 2,015 Service Fee (Incl. Tax) Rs. 35 Total Amount Rs. 2,050";
    expect(parseNayaPayEmail(mail("You paid a traffic challan of Rs. 2,015", body, "2026-08-05T09:00:07Z")))
      .toMatchObject({ confidence: "low", reason: expect.stringContaining("matches the amount before fees") });
  });
});

describe("refund parsing", () => {
  test("a refund that states Total Amount Refunded is money in for that amount, vendor Refund: <merchant>", () => {
    const parsed = parseNayaPayEmail(fixture("refund"));
    expect(parsed).toEqual({ confidence: "high", kind: "refund", direction: "in", amountCents: 522900, vendorRaw: "Refund: ALFA PAYMENT GATEWAY", date: "2026-02-10", time: "17:06" });
    if (parsed.confidence === "high") expect(defaultCategoryFor(parsed)).toBe("Transfers");
  });

  test("the refunded total wins over the original charge quoted in the sentence", () => {
    const body = "Your transaction of Rs. 5,229 at SHOP was unsuccessful, we've refunded some of the amount. SHOP Refund 10 Feb 2026, 05:06 PM Rs. 4,000 AMOUNT DETAILS Total Amount Refunded Rs. 4,000";
    expect(parseNayaPayEmail(mail("Refund for your transaction at SHOP", body, "2026-02-10T12:06:53Z"))).toMatchObject({ confidence: "high", amountCents: 400000 });
  });

  test("with no refunded amount the email is a review with the merchant, money in and a clear reason, never the original charge", () => {
    const body = "Your transaction of Rs. 5,229 at SHOP was unsuccessful, but we've refunded some of the amount back to your NayaPay wallet. SHOP Refund 10 Feb 2026, 05:06 PM AMOUNT DETAILS";
    expect(parseNayaPayEmail(mail("Refund for your transaction at SHOP ✅", body, "2026-02-10T12:06:53Z"))).toEqual({
      confidence: "low", reason: "Refund amount not in the email. Enter the refunded amount from your NayaPay wallet history.",
      hint: { vendorRaw: "Refund: SHOP", direction: "in", kind: "refund", date: "2026-02-10" },
    });
  });

  test("a refund with no money at all is still a review (not skipped as a promo)", () => {
    expect(parseNayaPayEmail(mail("Refund for your transaction at SHOP", "We refunded your wallet."))).toMatchObject({ confidence: "low", hint: { vendorRaw: "Refund: SHOP", direction: "in" } });
  });

  test("a refund amount with more than two decimals is a review", () => {
    const body = "SHOP Refund 10 Feb 2026, 05:06 PM AMOUNT DETAILS Total Amount Refunded Rs. 12.345";
    expect(parseNayaPayEmail(mail("Refund for your transaction at SHOP", body, "2026-02-10T12:06:53Z"))).toMatchObject({ confidence: "low", reason: expect.stringContaining("decimal") });
  });
});

type Fake = GmailClient & { getMessage: ReturnType<typeof vi.fn>; listMessages: ReturnType<typeof vi.fn> };
const fakeClient = (messages: GmailMessage[]): Fake => ({
  listMessages: vi.fn(async () => ({ messages: messages.map((m) => ({ id: m.id })) })),
  getMessage: vi.fn(async (id: string) => messages.find((m) => m.id === id)!),
});
const rowOf = async (gmailMessageId: string) => (await db().select().from(transactions).where(eq(transactions.gmailMessageId, gmailMessageId)))[0];

describe("capture of the new kinds", () => {
  const withIds = (): GmailMessage[] => ["bill-ptcl", "bill-fee", "challan", "refund"].map((id) => ({ ...fixture(id), logoFileId: null }));

  test("the sweep stores bill, challan and refund rows with the right vendor, category and sign", async () => {
    const fbr = mail("You paid your Federal Board of Revenue bill for the month", billBody("Federal Board of Revenue", "12,000"), "2026-11-17T06:03:03Z", "fbr");
    const token = mail("You paid your PITB Token Tax bill for the month", billBody("PITB Token Tax", "3,500"), "2026-11-17T06:03:03Z", "token");
    await runCaptureSweep(db(), fakeClient([...withIds(), fbr, token]), userId);
    const row = async (id: string) => { const r = await rowOf(id); return { amount: r.amount, vendor: r.vendorRaw, category: r.category, status: r.reviewStatus, date: r.date, kind: JSON.parse(r.provenance).kind }; };
    expect(await row("bill-ptcl")).toEqual({ amount: -589000, vendor: "PTCL bill", category: "Utilities", status: "committed", date: "2026-11-17", kind: "bill_paid" });
    expect(await row("bill-fee")).toMatchObject({ amount: -102500, category: "Utilities" });
    expect(await row("challan")).toEqual({ amount: -201500, vendor: "Traffic challan", category: "Transport", status: "committed", date: "2026-08-05", kind: "bill_paid" });
    expect(await row("refund")).toEqual({ amount: 522900, vendor: "Refund: ALFA PAYMENT GATEWAY", category: "Transfers", status: "committed", date: "2026-02-10", kind: "refund" });
    expect(await row("fbr")).toMatchObject({ amount: -1200000, vendor: "FBR", category: "Uncategorized", status: "committed" });
    expect(await row("token")).toMatchObject({ amount: -350000, vendor: "PITB Token Tax", category: "Transport" });
  });

  test("the user's own category rule for the vendor still wins over the default", async () => {
    await correctCategory(db(), "PTCL bill", "Groceries", userId);
    await runCaptureSweep(db(), fakeClient(withIds()), userId);
    expect((await rowOf("bill-ptcl")).category).toBe("Groceries");
  });

  test("a refund with no amount becomes a pending review: Refund: <merchant>, amount 0, the reason, money in remembered", async () => {
    const body = "Your transaction of Rs. 5,229 at SHOP was unsuccessful, but we've refunded some of the amount. SHOP Refund 10 Feb 2026, 05:06 PM AMOUNT DETAILS";
    const refund = mail("Refund for your transaction at SHOP", body, "2026-02-10T12:06:53Z", "refund-noamt");
    const res = await runCaptureSweep(db(), fakeClient([refund]), userId);
    expect(res).toMatchObject({ committed: 0, quarantined: 1 });
    const row = await rowOf("refund-noamt");
    expect(row).toMatchObject({ amount: 0, vendorRaw: "Refund: SHOP", vendorNormalized: "refund: shop", reviewStatus: "pending_review", category: "Uncategorized", date: "2026-02-10" });
    expect(JSON.parse(row.provenance)).toMatchObject({
      quarantineReason: "Refund amount not in the email. Enter the refunded amount from your NayaPay wallet history.",
      kind: "refund", expectedDirection: "in", capturedVendor: "Refund: SHOP", capturedDate: "2026-02-10", parserVersion: 3,
    });
  });

  test("an ordinary quarantine still starts from the sender and the receive date, and records them for the re-read", async () => {
    const odd = mail("You got Rs. 1,000 from Someone", "Something unexpected Rs. 1,000", "2026-11-10T20:30:00Z", "odd");
    await runCaptureSweep(db(), fakeClient([odd]), userId);
    const row = await rowOf("odd");
    expect(row).toMatchObject({ amount: 0, vendorRaw: "NayaPay <service@nayapay.com>", reviewStatus: "pending_review", date: "2026-11-11" });
    expect(JSON.parse(row.provenance)).toMatchObject({ capturedVendor: "NayaPay <service@nayapay.com>", capturedDate: "2026-11-11" });
  });

  test("backfill reads the new kinds too", async () => {
    const client = fakeClient(withIds());
    const res = await runBackfill(db(), client, userId, { maxMessagesPerChunk: 10 });
    expect(res.committed).toBe(4);
    expect(client.listMessages.mock.calls[0][2]).toBe(NAYAPAY_QUERY);
  });
});
