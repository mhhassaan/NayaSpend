import type { GmailMessage } from "./gmailClient";
import { normalize } from "../services/categorizationEngine";
import { karachiDateFromInternalDate, karachiToday } from "../utils/karachiDate";

export { karachiToday };

export function parseCardAuthorization(email: GmailMessage) {
  if (!/^Card Authorization$/i.test(email.subject.trim())) return null;
  const text = email.bodyText.replace(/\s+/g, " ");
  const match = text.match(/\byou have authorized\s+(.+?)\s+on\s+((?:Visa|Mastercard|Master\s*Card|PayPak|Pay\s*Pak|UnionPay|Union\s*Pay)\s+(?:Physical|Virtual)\s*-\s*\d{4})\b/i);
  const authorizedOn = karachiDateFromInternalDate(email.internalDate);
  if (!match || !authorizedOn) return null;
  const originalRaw = match[1].trim();
  let merchantRaw = originalRaw.replace(/[.,;\s]+$/, "");
  const country = merchantRaw.match(/(?:\s+|#)([A-Z]{2})$/)?.[1] ?? null;
  if (country) merchantRaw = merchantRaw.slice(0, -country.length).replace(/#$/, "").trim();
  const phone = merchantRaw.match(/\s+(\+?\d[\d()-]*(?:[ -]\d[\d()-]*)*)$/)?.[1] ?? null;
  if (phone) merchantRaw = merchantRaw.slice(0, -phone.length).trim();
  merchantRaw = merchantRaw.replace(/[.,;\s]+$/, "");
  if (!merchantRaw) return null;
  return {
    merchantRaw, originalRaw, merchantNormalized: normalize(merchantRaw), phone, country,
    cardLabel: match[2].replace(/\s*-\s*/g, "-"),
    authorizedOn,
    isHold: /\btemp(?:orary)?\s+hold\b/i.test(originalRaw) ? 1 : 0,
  };
}
