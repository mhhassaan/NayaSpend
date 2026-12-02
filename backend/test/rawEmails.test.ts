import { describe, expect, test } from "vitest";
import { parseNayaPayEmail } from "../src/adapters/parseNayaPayEmail";
import { parseCardAuthorization } from "../src/adapters/parseCardAuthorization";
import { decideScope } from "../src/adapters/nayapayScope";
import { RAW_EMAILS, type RawEmailName } from "./fixtures/rawEmails";
import { loadRawEmail, getMessageFromJson } from "./helpers/gmailRaw";

// Every real template, through the production path: Gmail message JSON ->
// createGmailClient.getMessage (MIME walk, charset, HTML to text) -> scope ->
// parser. The JSON is the redacted real email.

type Expected = { amountCents: number; direction: "in" | "out"; vendorRaw: string; date: string; kind: string; logoFileId: string | null };

const ROWS: Record<string, Expected> = {
  "spend-pos-golahore": { amountCents: 300000, direction: "out", vendorRaw: "GO LAHORE PK", date: "2026-11-27", kind: "spent", logoFileId: null },
  "spend-foodpanda": { amountCents: 216999, direction: "out", vendorRaw: "Foodpanda Karachi Pakista00000000000 PK", date: "2026-11-27", kind: "spent", logoFileId: "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65dc46e6b0ec43633e964144.png" },
  "spend-openai-fx-1": { amountCents: 155913, direction: "out", vendorRaw: "OPENAI +15550100000 US", date: "2026-10-20", kind: "spent", logoFileId: "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f311f9ceddd17aaecc558e.png" },
  "spend-openai-fx-2": { amountCents: 156106, direction: "out", vendorRaw: "OPENAI *CHATGPT SUBSCR +15550100000 US", date: "2026-11-20", kind: "spent", logoFileId: "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f311f9ceddd17aaecc558e.png" },
  "cash-withdrawal": { amountCents: 500000, direction: "out", vendorRaw: "Cash withdrawal: Bank Alfalah ATM", date: "2026-11-29", kind: "withdrawal", logoFileId: "UPLOAD_DIRECTORY/BANKICONS/ALFH.png" },
  "topup-reversed": { amountCents: 25000, direction: "in", vendorRaw: "Reversal: Zong mobile top-up", date: "2026-11-16", kind: "reversal", logoFileId: "UPLOAD_DIRECTORY/DASHBOARDICONS/ZONG_REVERSAL.png" },
  "received-money": { amountCents: 250000, direction: "in", vendorRaw: "Sara Malik", date: "2026-11-29", kind: "got", logoFileId: "UPLOAD_DIRECTORY/BANKICONS/UNIL.png" },
  "mtag-recharge": { amountCents: 50000, direction: "out", vendorRaw: "M-Tag Recharge", date: "2026-11-28", kind: "mtag", logoFileId: "UPLOAD_DIRECTORY/MERCHANT/ROUND/65604e0cadc06705cc46e27a.png" },
  "bundle-subscription": { amountCents: 150000, direction: "out", vendorRaw: "Jazz Mobile Bundle", date: "2026-11-29", kind: "bundle", logoFileId: "UPLOAD_DIRECTORY/DASHBOARDICONS/JAZZ.png" },
  // Bill paid, traffic challan and refund (Total Amount Refunded) from real mails; the refund's only image is NayaPay chrome, so no logo.
  "bill-paid": { amountCents: 589000, direction: "out", vendorRaw: "PTCL bill", date: "2026-11-17", kind: "bill_paid", logoFileId: "UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png" },
  "traffic-challan": { amountCents: 201500, direction: "out", vendorRaw: "Traffic challan", date: "2026-08-05", kind: "bill_paid", logoFileId: "UPLOAD_DIRECTORY/MERCHANT/ROUND/65a7abe5ebe50a24409df2f2.png" },
  refund: { amountCents: 522900, direction: "in", vendorRaw: "Refund: ALFA PAYMENT GATEWAY", date: "2026-02-10", kind: "refund", logoFileId: null },
};

describe("real NayaPay emails (redacted raw Gmail JSON)", () => {
  for (const [name, expected] of Object.entries(ROWS)) {
    test(`${name} becomes a committed ${expected.direction} row`, async () => {
      const message = await loadRawEmail(name as RawEmailName);
      expect(decideScope(message)).toMatchObject({ inScope: true });
      const parsed = parseNayaPayEmail(message);
      expect(parsed).toMatchObject({ confidence: "high", amountCents: expected.amountCents, direction: expected.direction, vendorRaw: expected.vendorRaw, date: expected.date, kind: expected.kind });
      expect(message.logoFileId ?? null).toBe(expected.logoFileId);
    });
  }

  test("the HTML body reaches the parser as clean text: no tags, entities or comment debris", async () => {
    for (const name of Object.keys(RAW_EMAILS) as RawEmailName[]) {
      const { bodyText } = await loadRawEmail(name);
      expect(bodyText).not.toMatch(/<[a-z/!]|&#?\w+;|-->|\[if /i);
      expect(bodyText.length).toBeGreaterThan(100);
    }
  });

  test("a failed online transaction is not a spend: skipped as failed_transaction", async () => {
    const message = await loadRawEmail("failed-transaction");
    expect(decideScope(message)).toMatchObject({ inScope: true, kind: "failed" });
    expect(parseNayaPayEmail(message)).toMatchObject({ confidence: "skip", code: "failed_transaction" });
  });

  test("a refund whose table has no refunded total is a pending review with the merchant and money-in filled, not a guess", async () => {
    const message = await loadRawEmail("refund");
    const noTotal = { ...message, bodyText: message.bodyText.replace(/Total Amount Refunded\s+Rs\.\s*[\d,]+/i, "Total Amount Refunded") };
    expect(parseNayaPayEmail(noTotal)).toMatchObject({
      confidence: "low", reason: expect.stringContaining("Refund amount not in the email"),
      hint: { vendorRaw: "Refund: ALFA PAYMENT GATEWAY", direction: "in", kind: "refund", date: "2026-02-10" },
    });
  });

  test("a new-bill notice is not a payment: skipped as bill_notice", async () => {
    const message = await loadRawEmail("ptcl-bill");
    expect(decideScope(message)).toMatchObject({ inScope: true, kind: "bill" });
    expect(parseNayaPayEmail(message)).toMatchObject({ confidence: "skip", code: "bill_notice" });
  });

  test("a card authorization becomes an authorization row with merchant, country, phone and card", async () => {
    const message = await loadRawEmail("card-authorization");
    expect(decideScope(message)).toMatchObject({ inScope: true, kind: "authorization" });
    expect(parseCardAuthorization(message)).toMatchObject({ merchantRaw: "NAMIFY DOMAINS INC", country: "AE", phone: "+97150000000", cardLabel: "Visa Physical-0000", authorizedOn: "2026-11-14" });
  });

  test("the plain part is a one-byte stub in every sample, and the HTML part wins", async () => {
    for (const name of Object.keys(RAW_EMAILS) as RawEmailName[]) {
      const payload = RAW_EMAILS[name].payload as { parts: { parts: { parts: { mimeType: string; body: { size: number } }[] }[] }[] };
      const alternative = payload.parts[0].parts[0];
      const plain = alternative.parts.find((p) => p.mimeType === "text/plain")!;
      expect(plain.body.size).toBeLessThan(200);
    }
  });

  test("a forged DKIM verdict on otherwise identical mail is rejected before parsing", async () => {
    const forged = structuredClone(RAW_EMAILS["spend-pos-golahore"]);
    for (const header of forged.payload.headers) {
      if (header.name === "Authentication-Results") header.value = "mx.google.com; dkim=fail header.i=@nayapay.com; spf=fail smtp.mailfrom=service@nayapay.com; dmarc=fail header.from=nayapay.com";
    }
    expect(decideScope(await getMessageFromJson(forged))).toEqual({ inScope: false, reason: "sender_not_authenticated" });
    expect(decideScope(await loadRawEmail("spend-pos-golahore"))).toMatchObject({ inScope: true });
  });

  test("every merchant-logo fileId found is a strict NayaPay fileId and chrome images are ignored", async () => {
    for (const name of Object.keys(RAW_EMAILS) as RawEmailName[]) {
      const { logoFileId } = await loadRawEmail(name);
      if (logoFileId) expect(logoFileId).toMatch(/^UPLOAD_DIRECTORY\/[A-Z0-9_/]+\/[A-Za-z0-9_.-]+\.png$/);
      expect(logoFileId ?? "").not.toContain("EMAILASSETS");
    }
    expect((await loadRawEmail("cash-withdrawal")).logoFileId).toBe("UPLOAD_DIRECTORY/BANKICONS/ALFH.png");
  });
});
