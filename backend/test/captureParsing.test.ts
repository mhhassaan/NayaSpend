import { describe, expect, test } from "vitest";
import { decodeHtmlEntities, stripHtmlToText } from "../src/adapters/gmailClient";
import { parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import { decideScope, isNayaPaySender, senderAuthenticated, subjectKey } from "../src/adapters/nayapayScope";
import { getMessageFromJson, NAYAPAY_RECEIPT_HTML as receiptHtml, syntheticGmailJson } from "./helpers/gmailRaw";

// Synthetic emails, built as Gmail API JSON and run through the same getMessage -> parser path as production.
const RECEIVED = String(Date.parse("2026-11-11T11:00:00Z")); // 11 Nov 2026, 16:00 Karachi

async function parse(subject: string, html: string, overrides: { internalDate?: string; plain?: string; from?: string } = {}) {
  const parts = [...(overrides.plain !== undefined ? [{ mime: "text/plain", text: overrides.plain }] : []), { mime: "text/html", text: html }];
  const message = await getMessageFromJson(syntheticGmailJson({ subject, parts, internalDate: overrides.internalDate ?? RECEIVED, ...(overrides.from ? { from: overrides.from } : {}) }));
  return { message, result: parseNayaPayEmail(message) };
}

describe("HTML bodies", () => {
  test("an HTML-only receipt with cells that touch ('<td>Amount Paid</td><td>Rs. 301</td>') parses high-confidence", async () => {
    const { message, result } = await parse("You spent Rs. 301 at SAMPLE STORE", receiptHtml([["Amount Paid", "Rs. 301"], ["Total Amount", "Rs. 301"]]));
    expect(message.bodyText).toContain("Amount Paid Rs. 301");
    expect(result).toMatchObject({ confidence: "high", amountCents: 30100, vendorRaw: "SAMPLE STORE", date: "2026-11-11" });
  });

  test("a 'view in your browser' text stub does not beat the real HTML receipt", async () => {
    const { message, result } = await parse("You spent Rs. 301 at SAMPLE STORE", receiptHtml([["Amount Paid", "Rs. 301"]]), { plain: "View this email in your browser" });
    expect(message.bodyText).toContain("Merchant Details");
    expect(result.confidence).toBe("high");
  });

  test("a rich plain part wins over an HTML stub", async () => {
    const plain = "Amount Paid Rs. 301\nTotal Amount Rs. 301\nMerchant Details\nSAMPLE STORE\nMerchant UIC 1\n11 Nov 2026, 03:41 PM";
    const { message } = await parse("You spent Rs. 301 at SAMPLE STORE", "<html><body><p>Open in browser</p></body></html>", { plain });
    expect(message.bodyText).toContain("Merchant Details");
    expect(message.bodyText).not.toContain("Open in browser");
  });

  test("Outlook conditional comments and styles leave no debris", () => {
    const text = stripHtmlToText("<style>td{color:red}</style><!--[if mso]><table><tr><td><![endif]--><p>Amount Paid</p><!--[if mso]></td></tr></table><![endif]--><span>Rs.</span><span>301</span>");
    expect(text).toBe("Amount Paid\nRs. 301");
  });

  test("block and cell boundaries become whitespace", () => {
    expect(stripHtmlToText("<tr><td>Amount Paid</td><td>Rs. 301</td></tr><tr><td>Total</td><td>Rs. 301</td></tr>")).toBe("Amount Paid Rs. 301\nTotal Rs. 301");
  });

  test("a non-breaking space inside the amount is whitespace", async () => {
    const { result } = await parse("You spent Rs. 301 at SAMPLE STORE", receiptHtml([["Amount Paid", "Rs.&nbsp;301"]]));
    expect(result).toMatchObject({ confidence: "high", amountCents: 30100 });
  });
});

describe("entities and charsets", () => {
  test("numeric, hex and named entities decode once", async () => {
    expect(decodeHtmlEntities("McDonald&#039;s &amp; Co &#8211; Lahore &#x2019; &rsquo; &#x1F600;")).toBe("McDonald's & Co – Lahore ’ ’ \u{1F600}");
    expect(decodeHtmlEntities("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;"); // never double-decoded
    expect(decodeHtmlEntities("&bogus; &#0; &#xD800;")).toBe("&bogus; &#0; &#xD800;");
  });

  test("a vendor with entities, emoji and Urdu script survives to the row", async () => {
    const name = "McDonald&#039;s &amp; Co &#8211; Lahore";
    const { result } = await parse("You spent Rs. 500 at McDonald's", receiptHtml([["Amount Paid", "Rs. 500"]], name));
    expect(result).toMatchObject({ confidence: "high", vendorRaw: "McDonald's & Co – Lahore" });
    const urdu = await parse("You spent Rs. 500 at x", receiptHtml([["Amount Paid", "Rs. 500"]], "میری دکان \u{1F354}"));
    expect(urdu.result).toMatchObject({ confidence: "high", vendorRaw: "میری دکان \u{1F354}" });
  });

  test("a windows-1252 part is decoded with its declared charset (curly quote, euro sign)", async () => {
    // 0x92 = right single quote, 0x80 = euro sign in windows-1252; invalid as UTF-8.
    const html = receiptHtml([["Amount Paid", "Rs. 500"]], "Joe\u0092s Café");
    const bytes = Uint8Array.from([...html].map((c) => (c === "\u0092" ? 0x92 : c === "é" ? 0xe9 : c.charCodeAt(0))));
    const message = await getMessageFromJson(syntheticGmailJson({ subject: "You spent Rs. 500 at Joes", parts: [{ mime: "text/html", bytes, charset: "windows-1252" }], internalDate: RECEIVED }));
    expect(parseNayaPayEmail(message)).toMatchObject({ confidence: "high", vendorRaw: "Joe’s Café" });
  });

  test("an unknown charset label falls back to UTF-8 instead of throwing", async () => {
    const message = await getMessageFromJson(syntheticGmailJson({ subject: "You spent Rs. 500 at X", parts: [{ mime: "text/html", text: receiptHtml([["Amount Paid", "Rs. 500"]]), charset: "x-made-up" }], internalDate: RECEIVED }));
    expect(parseNayaPayEmail(message).confidence).toBe("high");
  });

  test("base64url with and without padding both decode", async () => {
    for (const padded of [true, false]) {
      const message = await getMessageFromJson(syntheticGmailJson({ subject: "You spent Rs. 500 at X", parts: [{ mime: "text/html", text: receiptHtml([["Amount Paid", "Rs. 500"]]), padded }], internalDate: RECEIVED }));
      expect(parseNayaPayEmail(message).confidence).toBe("high");
    }
  });

  test("an attachment-only body (attachmentId, no data) yields an empty body and is skipped, not crashed", async () => {
    const message = await getMessageFromJson(syntheticGmailJson({ subject: "You spent Rs. 500 at X", parts: [{ mime: "text/plain", attachmentId: "ANGjdJ_att" }], internalDate: RECEIVED }));
    expect(message.bodyText).toBe("");
    expect(parseNayaPayEmail(message).confidence).not.toBe("high");
  });
});

describe("amounts and fees", () => {
  const fee = (b: string, f: string, t: string) => receiptHtml([["Amount Paid", b], ["Service Fee (Incl. Tax)", f], ["Total Amount", t]]);

  test("spend with a service fee uses the total that the subject corroborates", async () => {
    expect((await parse("You spent Rs. 505 at SAMPLE STORE", fee("Rs. 500", "Rs. 5", "Rs. 505"))).result).toMatchObject({ confidence: "high", amountCents: 50500 });
  });

  test("subject equal to the pre-fee amount while a larger total exists is ambiguous: review, with a specific reason", async () => {
    const { result } = await parse("You spent Rs. 500 at SAMPLE STORE", fee("Rs. 500", "Rs. 5", "Rs. 505"));
    expect(result).toMatchObject({ confidence: "low", reason: expect.stringContaining("matches the amount before fees") });
  });

  test("send with a fee: subject == total is high; subject != total quarantines", async () => {
    const sent = (a: string, f: string, t: string) => receiptHtml([["Amount Sent", a], ["Service Fee (Incl. Tax)", f], ["Total Amount", t]], "Sara Malik");
    expect((await parse("You sent Rs. 515 to Sara Malik", sent("Rs. 500", "Rs. 15", "Rs. 515"))).result).toMatchObject({ confidence: "high", amountCents: 51500, direction: "out", vendorRaw: "Sara Malik" });
    expect((await parse("You sent Rs. 500 to Sara Malik", sent("Rs. 500", "Rs. 15", "Rs. 515"))).result.confidence).toBe("low");
  });

  test("no subject amount: base + fee == total is accepted, an unexplained gap is not", async () => {
    expect((await parse("You spent at SAMPLE STORE", fee("Rs. 500", "Rs. 5", "Rs. 505"))).result).toMatchObject({ confidence: "high", amountCents: 50500 });
    expect((await parse("You spent at SAMPLE STORE", fee("Rs. 500", "Rs. 5", "Rs. 777"))).result.confidence).toBe("low");
  });

  const foreign = (total: string) => receiptHtml([["Transaction Amount", "EUR 20"], ["Int. Transaction Fees", "Rs. 69.25"], ["SST on Int. Transaction Fees", "Rs. 10.39"], ["Total Amount", total]], "SOME SHOP +15550100000 DE");
  test("foreign spend (EUR/AED): total corroborated by the subject is high, a mismatch is low", async () => {
    expect((await parse("You spent Rs. 6,100.50 at SOME SHOP", foreign("Rs. 6,100.50"))).result).toMatchObject({ confidence: "high", amountCents: 610050 });
    expect((await parse("You spent Rs. 6,000 at SOME SHOP", foreign("Rs. 6,100.50"))).result.confidence).toBe("low");
  });

  test.each([
    ["Rs. 1,25,000.50", 12500050], ["Rs. 0.50", 50], ["Rs. 2471/-", 247100], ["PKR 500", 50000], ["Rs 1,250", 125000],
  ])("amount format %s", async (shown, cents) => {
    const subject = `You spent ${shown} at SAMPLE STORE`;
    expect((await parse(subject, receiptHtml([["Amount Paid", shown]]))).result).toMatchObject({ confidence: "high", amountCents: cents });
  });

  test.each(["Rs. 0", "PKR 1.234,50", "Rs. 12.345"])("unreadable or zero amount %s is quarantined", async (shown) => {
    expect((await parse(`You spent ${shown} at SAMPLE STORE`, receiptHtml([["Amount Paid", shown]]))).result.confidence).toBe("low");
  });

  test("merchants named like currencies do not fool the money match", async () => {
    for (const name of ["RS TRADERS", "PKR EXCHANGE CO"]) {
      const { result } = await parse("You spent Rs. 500 at " + name, receiptHtml([["Amount Paid", "Rs. 500"]], name));
      expect(result).toMatchObject({ confidence: "high", amountCents: 50000, vendorRaw: name });
    }
  });
});

describe("dates", () => {
  const spend = (date: string) => receiptHtml([["Amount Paid", "Rs. 100"]], "SAMPLE STORE", date);
  const at = (iso: string) => ({ internalDate: String(Date.parse(iso)) });

  test("a card expiry date before the real one is never taken as the transaction date", async () => {
    const html = `<html><body><p>Card valid till 01 Jan 2030, 12:00 AM</p>${spend("11 Nov 2026, 03:41 PM")}</body></html>`;
    expect((await parse("You spent Rs. 100 at SAMPLE STORE", html)).result).toMatchObject({ confidence: "high", date: "2026-11-11" });
  });

  test("a body date far from when the mail was received is quarantined with that reason, never trusted", async () => {
    const { result } = await parse("You spent Rs. 100 at SAMPLE STORE", spend("11 Nov 2030, 03:41 PM"));
    expect(result).toMatchObject({ confidence: "low", reason: expect.stringContaining("far from when it was received") });
  });

  test.each([
    ["12:00 AM", "11 Nov 2026, 12:00 AM", "2026-11-11", "2026-11-10T20:00:00Z"],
    ["12:00 PM", "11 Nov 2026, 12:00 PM", "2026-11-11", "2026-11-11T07:00:00Z"],
    ["late evening, mail already 1 Jan UTC", "31 Dec 2027, 11:59 PM", "2027-12-31", "2028-01-01T19:00:00Z"],
    ["leap day", "29 Feb 2028, 10:00 AM", "2028-02-29", "2028-02-29T05:00:00Z"],
    ["Sept spelling", "09 Sept 2026, 10:00 AM", "2026-09-09", "2026-09-09T05:00:00Z"],
    ["24-hour time", "11 Nov 2026, 15:41", "2026-11-11", "2026-11-11T10:41:00Z"],
    ["month first", "Nov 11, 2026, 03:41 PM", "2026-11-11", "2026-11-11T10:41:00Z"],
    ["full month name", "11 November 2026, 03:41 PM", "2026-11-11", "2026-11-11T10:41:00Z"],
  ])("%s", async (_name, shown, expected, received) => {
    expect((await parse("You spent Rs. 100 at SAMPLE STORE", spend(shown), at(received))).result).toMatchObject({ confidence: "high", date: expected });
  });

  test("a non-existent calendar date is quarantined", async () => {
    expect((await parse("You spent Rs. 100 at SAMPLE STORE", spend("31 Feb 2026, 10:00 AM"))).result).toMatchObject({ confidence: "low", reason: expect.stringContaining("not a real calendar date") });
  });

  test("with no date in the body the Karachi date of the receive time is used", async () => {
    const html = "<html><body><p>Amount Paid</p><p>Rs. 100</p><p>Merchant Details</p><p>SAMPLE STORE</p><p>Merchant UIC</p></body></html>";
    expect((await parse("You spent Rs. 100 at SAMPLE STORE", html, at("2026-11-10T20:30:00Z"))).result).toMatchObject({ confidence: "high", date: "2026-11-11" });
  });
});

describe("scope: sender and subject", () => {
  const gate = (from: string, subject = "You spent Rs. 5 at X", authenticationResults?: string) => decideScope({ from, subject, authenticationResults });

  test("sender variants", () => {
    expect(isNayaPaySender("NayaPay <service@nayapay.com>")).toBe(true);
    expect(isNayaPaySender("service@mail.nayapay.com")).toBe(true);
    expect(isNayaPaySender("SERVICE@NAYAPAY.COM")).toBe(true);
    expect(isNayaPaySender("service@nayapay.com.evil.io")).toBe(false);
    expect(isNayaPaySender("service@evilnayapay.com")).toBe(false);
    expect(isNayaPaySender('"NayaPay" <evil@example.com>')).toBe(false);
    expect(isNayaPaySender('"service@nayapay.com" <evil@example.com>')).toBe(false);
    expect(isNayaPaySender("")).toBe(false);
  });

  test("a forwarded copy from the user's own address is out of scope even with a matching subject", () => {
    expect(gate("Me <someone@gmail.com>", "Fwd: You spent Rs. 500 at SAMPLE STORE")).toEqual({ inScope: false, reason: "sender_not_nayapay" });
  });

  test("Authentication-Results: DKIM/DMARC pass for nayapay.com is accepted; fail, other domains and SPF-only are not", () => {
    expect(senderAuthenticated(undefined)).toBe(true);
    expect(senderAuthenticated("mx.google.com; dkim=pass header.i=@nayapay.com header.s=default; spf=pass smtp.mailfrom=service@nayapay.com; dmarc=pass (p=REJECT) header.from=nayapay.com")).toBe(true);
    expect(senderAuthenticated("mx.google.com; dkim=fail header.i=@nayapay.com; dmarc=fail header.from=nayapay.com")).toBe(false);
    expect(senderAuthenticated("mx.google.com; dkim=pass header.i=@evil.io; dmarc=pass header.from=evil.io")).toBe(false);
    expect(senderAuthenticated("mx.google.com; dkim=pass header.i=@evilnayapay.com")).toBe(false);
    expect(senderAuthenticated("mx.google.com; spf=pass smtp.mailfrom=service@nayapay.com")).toBe(false);
    expect(gate("service@nayapay.com", "You spent Rs. 5 at X", "mx.google.com; dkim=fail header.i=@nayapay.com")).toEqual({ inScope: false, reason: "sender_not_authenticated" });
  });

  test.each(["Your OTP is 123456", "Security alert: new device login", "Monthly statement is ready", "Welcome to NayaPay", "Verify your email"])("noise subject %s is unmatched, not parsed", (subject) => {
    expect(gate("service@nayapay.com", subject)).toEqual({ inScope: false, reason: "unmatched_subject" });
  });

  test.each(["You got 20% cashback this Eid!", "You sent feedback", "Your card was reversed", "Security alert: login reversed"])("promo wording %s passes the subject gate but has no money, so the parser skips it", (subject) => {
    expect(gate("service@nayapay.com", subject)).toMatchObject({ inScope: true });
    expect(parseNayaPayEmail({ id: "x", threadId: "t", subject, from: "service@nayapay.com", internalDate: RECEIVED, bodyText: "Download the app and earn rewards." })).toMatchObject({ confidence: "skip", code: "no_money_token" });
  });

  test("subject keys collapse digits and drop emoji", () => {
    expect(subjectKey("You got Rs. 2,500.50 from X \u{1F389}")).toBe("You got Rs. # from X");
    expect(subjectKey("OTP 123456 for card 4242")).toBe("OTP # for card #");
  });
});
