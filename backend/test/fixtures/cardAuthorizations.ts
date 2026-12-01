import type { GmailMessage } from "../../src/adapters/gmailClient";

export function authorizationEmail(merchant = "GITHUB, INC. +18774484820 US", overrides: Partial<GmailMessage> = {}): GmailMessage {
  return { id: "authorization-1", threadId: "thread-1", from: "service@nayapay.com", subject: "Card Authorization",
    internalDate: String(Date.parse("2026-11-01T20:00:00Z")),
    bodyText: `Hi Muhammad! You have authorized ${merchant} on Visa Virtual-6548. If you did not provide your card details to this merchant, please contact them immediately to remove your card information.`, ...overrides };
}
export const realAuthorizationSamples = [
  { raw: "NAMIFY DOMAINS INC. +97144487934 AE", merchant: "NAMIFY DOMAINS INC", phone: "+97144487934", country: "AE", card: "Visa Physical-8978" },
  { raw: "NAME.COM +17208009072 US", merchant: "NAME.COM", phone: "+17208009072", country: "US", card: "Visa Physical-8978" },
  { raw: "FOOD PANDA KARACHI PK", merchant: "FOOD PANDA KARACHI", phone: null, country: "PK", card: "Visa Virtual-6548" },
  { raw: "GOOGLE *TEMPORARY HOLD g.co/helppay#GB", merchant: "GOOGLE *TEMPORARY HOLD g.co/helppay", phone: null, country: "GB", card: "Visa Virtual-6548" },
  { raw: "GITHUB, INC. +18774484820 US", merchant: "GITHUB, INC", phone: "+18774484820", country: "US", card: "Visa Virtual-6548" },
  { raw: "Lucid Software Inc. 844-4658243 US", merchant: "Lucid Software Inc", phone: "844-4658243", country: "US", card: "Visa Virtual-6548" },
];
