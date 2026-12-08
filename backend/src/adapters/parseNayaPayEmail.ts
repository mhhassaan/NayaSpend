import type { GmailMessage } from "./gmailClient";
import { daysBetween, karachiDateFromInternalDate } from "../utils/karachiDate";

export type NayaPayEmailKind =
  | "spent" | "sent" | "got" | "bundle" | "topup" | "mtag" | "reversal" | "authorization"
  // Cash withdrawn at an ATM: money out of the wallet, so a row.
  | "withdrawal"
  // A bill, tax or traffic challan paid from the wallet (money out): "You paid your PTCL bill ...", "You paid a traffic challan of Rs. N".
  | "bill_paid"
  // A merchant refund (money in): the amount is usually in the table as "Total Amount Refunded".
  | "refund"
  // Not money movement: a declined/failed attempt and a "new bill is ready" (or "bill is due tomorrow") notice.
  | "failed" | "bill";

export type ParsedTransaction = {
  amountCents: number;
  direction: "in" | "out";
  date: string;
  /** The receipt's own Karachi wall-clock time, "HH:MM" (24h), when the email prints one. */
  time?: string;
  vendorRaw: string;
  kind: NayaPayEmailKind;
};

/** Why a matched email deliberately produces no row. Each is recorded and counted by the adapter, never silently dropped. */
export type SkipCode = "failed_transaction" | "bill_notice" | "no_money_token";

/**
 * What a low-confidence parse still knows for sure, so the review row can start from it
 * (a refund is money in from a known merchant even when its amount is missing).
 */
export type QuarantineHint = { vendorRaw: string; direction: "in" | "out"; kind: NayaPayEmailKind; date?: string };

export type ParsedEmailResult =
  | ({ confidence: "high" } & ParsedTransaction)
  | { confidence: "low"; reason: string; hint?: QuarantineHint }
  | { confidence: "skip"; code: SkipCode; reason: string };

const LEADING_YOU = /^\s*you\b/i;
const BILL_PAID_SUBJECT = /^\s*You paid your\s+(.+?)\s+bill\b/i;
const CHALLAN_SUBJECT = /^\s*You paid a traffic challan of\s+(?:Rs\.?|PKR)/i;
const REFUND_SUBJECT = /^\s*Refund for your transaction at\s+(.+)$/i;
// "Your PTCL bill is due tomorrow", "Bill Due Tomorrow": a reminder about a bill already announced (never opens with "You ...").
const BILL_DUE_SUBJECT = /\bbill\b[^\n]*\bdue\b/i;
export const isBillReminderSubject = (subject: string) => !LEADING_YOU.test(subject) && BILL_DUE_SUBJECT.test(subject);

// The subject is the only scope key the Gmail query and the local rule share,
// so keep them aligned with NAYAPAY_QUERY in gmailClient.ts.
export function classifyNayaPaySubject(subject: string): NayaPayEmailKind | null {
  if (/^Card Authorization$/i.test(subject.trim())) return "authorization";
  // Checked before every keyword rule below: a biller or merchant name can contain "failed", "reversed" or "bill".
  if (BILL_PAID_SUBJECT.test(subject) || CHALLAN_SUBJECT.test(subject)) return "bill_paid";
  if (REFUND_SUBJECT.test(subject)) return "refund";
  if (/\breversed\b/i.test(subject)) return "reversal";
  if (/\bnew bill\b/i.test(subject) || /\bbill from\b/i.test(subject)) return "bill";
  if (isBillReminderSubject(subject)) return "bill";
  // "You spent Rs. 5 at FAILED BANK" is a spend: only subjects that do not open
  // with a "You ..." phrase can be a failed attempt.
  if (!LEADING_YOU.test(subject) && /\bfailed\b/i.test(subject)) return "failed";
  if (/\bcash withdrawal\b/i.test(subject) || /^\s*you withdrew\b/i.test(subject)) return "withdrawal";
  const lower = subject.toLowerCase();
  const phrases = [
    ["you spent", "spent"], ["you sent", "sent"], ["you got", "got"],
    ["you subscribed", "bundle"], ["you topped up", "topup"], ["you recharged", "mtag"],
  ] as const;
  return phrases.find(([phrase]) => lower.includes(phrase))?.[1] ?? null;
}

const MONEY = String.raw`\s+(?:Rs\.?|PKR)\s*([\d,]+)(?:\.(\d+))?`;
const MONEY_TOKEN = /\b(?:Rs\.?|PKR)\s*\d/i;
const MERCHANT_DETAILS_VALUE = /Merchant Details\s+(.+?)(?:\n|$)/i;
const MERCHANT_DETAILS_PATTERN = /Merchant Details\s+([\s\S]*?)\s*Merchant UIC/i;
const VENDOR_PATTERN = /\b(?:at|to)\s+([A-Za-z0-9][A-Za-z0-9 &'-]*?)(?:\s+on\s|\.|,|$)/;
// Subjects end in an emoji ("... 🎉"); a vendor must never keep it.
const TRAILING_SYMBOLS = /[\s\p{Extended_Pictographic}\p{Emoji_Modifier}‍️]+$/u;
const cleanSubject = (subject: string) => subject.replace(TRAILING_SYMBOLS, "").trim();

type Amount = { cents: number } | { tooPrecise: true } | null;

function labelledMatch(text: string, label: string): RegExpMatchArray | null {
  return text.match(new RegExp(`\\b(?:${label.replace(/ /g, "\\s+")})${MONEY}`, "i"));
}

/** Zero is allowed here (a Rs. 0 service fee is normal); callers decide whether zero is acceptable for the amount. */
function amountOf(match: RegExpMatchArray | null): Amount {
  if (!match) return null;
  if ((match[2]?.length ?? 0) > 2) return { tooPrecise: true };
  const value = Math.round(Number(`${match[1].replace(/,/g, "")}.${match[2] ?? "0"}`) * 100);
  return Number.isSafeInteger(value) && value >= 0 ? { cents: value } : null;
}

const centsOf = (amount: Amount): number | null => (amount && "cents" in amount ? amount.cents : null);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORD = String.raw`(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)`;
const DAY_FIRST = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+${MONTH_WORD}\.?,?[\s-]+(\d{4})\b(?:,?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?)?`, "gi");
const MONTH_FIRST = new RegExp(String.raw`\b${MONTH_WORD}\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b(?:,?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?)?`, "gi");
const DAY_FIRST_ONE = new RegExp(DAY_FIRST.source, "i");
const MONTH_FIRST_ONE = new RegExp(MONTH_FIRST.source, "i");
// A date that describes something other than the transaction: card expiry, due date.
const NOT_THE_TRANSACTION = /(?:valid\s*(?:till|thru|through|until|upto|up to)|expir\w*|exp\.?|due(?:\s+date)?(?:\s+by)?|before|until|till)\W{0,3}$/i;
const AMOUNT_ANCHOR = /AMOUNT DETAILS|\bAmount\s+(?:Paid|Sent|Received|Withdrawn)\b|\bTransaction Amount\b/i;
const MAX_DAYS_FROM_RECEIVED = 3;

type DateCandidate = { index: number; date: string; hasTime: boolean; time?: string };

function isRealDate(year: number, month: number, day: number): string | null {
  const date = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function monthNumber(word: string): number {
  return MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
}

/** "HH:MM" (24h) from a receipt's clock, e.g. 09:07 PM -> 21:07; undefined when absent or not a real time. */
function clockTime(hour?: string, minute?: string, meridiem?: string): string | undefined {
  if (hour === undefined || minute === undefined) return undefined;
  let h = Number(hour);
  const m = Number(minute);
  if (meridiem) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (/p/i.test(meridiem) ? 12 : 0);
  }
  if (h > 23 || m > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function dateCandidates(body: string): { candidates: DateCandidate[]; impossible: string | null } {
  const candidates: DateCandidate[] = [];
  let impossible: string | null = null;
  const add = (match: RegExpExecArray, day: string, month: string, year: string, hour?: string, minute?: string, meridiem?: string) => {
    if (NOT_THE_TRANSACTION.test(body.slice(Math.max(0, match.index - 32), match.index))) return;
    const date = isRealDate(Number(year), monthNumber(month), Number(day));
    if (date) candidates.push({ index: match.index, date, hasTime: hour !== undefined, time: clockTime(hour, minute, meridiem) });
    else impossible ??= `${day} ${month} ${year}`;
  };
  for (const m of body.matchAll(DAY_FIRST)) add(m, m[1], m[2], m[3], m[4], m[5], m[6]);
  for (const m of body.matchAll(MONTH_FIRST)) add(m, m[2], m[1], m[3], m[4], m[5], m[6]);
  for (const m of body.matchAll(/\bon\s+(\d{4})-(\d{2})-(\d{2})\b/gi)) {
    const date = isRealDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (date) candidates.push({ index: m.index ?? 0, date, hasTime: false });
    else impossible ??= `${m[1]}-${m[2]}-${m[3]}`;
  }
  candidates.sort((a, b) => a.index - b.index);
  return { candidates, impossible };
}

/** The receipt's printed clock ("HH:MM", Karachi) for a known date, from any text that holds the stamp (e.g. a stored excerpt). */
export function receiptClock(text: string, date: string): string | undefined {
  return dateCandidates(text).candidates.find((c) => c.date === date && c.time)?.time;
}

/**
 * The transaction date: the receipt's own stamp (already Karachi local time, so
 * its calendar date is kept as is), anchored to the transaction block (the
 * timestamped date nearest above the amount section, never a card expiry or due
 * date) and sanity-checked against when Gmail received the mail. With no date in
 * the body at all it falls back to the Karachi date of the receive time.
 */
function extractDate(email: GmailMessage): { date: string; time?: string } | { reason: string } {
  const received = karachiDateFromInternalDate(email.internalDate);
  const { candidates, impossible } = dateCandidates(email.bodyText);
  if (candidates.length === 0) {
    if (impossible) return { reason: "The transaction date in the email is not a real calendar date. Enter the purchase date shown on the receipt." };
    return received ? { date: received } : { reason: "The transaction date could not be read. Enter the purchase date shown on the receipt." };
  }
  const timed = candidates.filter((c) => c.hasTime);
  const pool = timed.length > 0 ? timed : candidates;
  const anchor = email.bodyText.search(AMOUNT_ANCHOR);
  const above = anchor >= 0 ? pool.filter((c) => c.index < anchor) : [];
  const chosen = above.length > 0 ? above[above.length - 1] : pool[0];
  if (received && daysBetween(chosen.date, received) > MAX_DAYS_FROM_RECEIVED) {
    return { reason: `The date in the email (${chosen.date}) is far from when it was received (${received}). Check the receipt and enter the purchase date.` };
  }
  return { date: chosen.date, ...(chosen.time ? { time: chosen.time } : {}) };
}

const AMOUNT_LABEL: Record<NayaPayEmailKind, string> = {
  sent: "Amount Sent", got: "Amount Received", withdrawal: "Amount Withdrawn", reversal: "Amount Paid|Amount Reversed|of",
  spent: "Amount Paid|spent", bundle: "Amount Paid", topup: "Amount Paid", mtag: "Amount Paid",
  authorization: "Amount Paid", failed: "Amount Paid", bill: "Amount",
  bill_paid: "Amount Paid|Transaction Amount", refund: "Total Amount Refunded|Amount Refunded|Refunded Amount|Refund Amount",
};

type AmountResult = { cents: number } | { reason: string };

/**
 * Amount, fees included. NayaPay prints the figure the wallet actually paid as
 * `Total Amount` and the subject carries the same total, so: subject == total is
 * the corroborated case; a subject that matches only the principal while a
 * larger total exists is ambiguous and is sent to review rather than guessed.
 */
function resolveAmount(kind: NayaPayEmailKind, email: GmailMessage): AmountResult {
  const { subject, bodyText } = email;
  const base = amountOf(labelledMatch(bodyText, AMOUNT_LABEL[kind]));
  const total = amountOf(labelledMatch(bodyText, "Total Amount"));
  const fee = amountOf(labelledMatch(bodyText, String.raw`Service Fee(?:\s*\([^)]*\))?`));
  const inSubject = amountOf(subject.match(new RegExp(MONEY, "i")));
  const tooPrecise = [base, total, inSubject].some((a) => a && "tooPrecise" in a);
  if (tooPrecise) return { reason: "The amount has more than two decimal places. Check the receipt and enter the final amount in rupees." };

  const b = centsOf(base), t = centsOf(total), s = centsOf(inSubject), f = centsOf(fee);

  // Foreign receipts expose principal + fees rather than a single Amount Paid.
  // Only the total is usable, and only when the subject corroborates it.
  if (kind === "spent" && /\bTransaction Amount\b/i.test(bodyText)) {
    if (s === null || s !== t) return { reason: "Ambiguous foreign transaction total: we could not tell which PKR total includes all fees. Check the receipt and enter the final amount." };
    return s > 0 ? { cents: s } : { reason: "The transaction amount could not be read. Check the receipt and enter the amount." };
  }

  let chosen: number | null;
  if (t !== null) {
    if (s !== null) {
      if (s === t) chosen = t;
      else return { reason: `The subject amount does not match the receipt total${b !== null && s === b ? " (it matches the amount before fees)" : ""}, so we could not tell what was charged. Check the receipt and enter the final amount.` };
    } else if (b === null || b === t || (f !== null && b + f === t)) chosen = t;
    else return { reason: "The receipt amount and total disagree and the subject has no amount to settle it. Check the receipt and enter the final amount." };
  } else if (b !== null) {
    if (s !== null && s !== b) return { reason: "The subject amount and the receipt amount disagree. Check the receipt and enter the final amount." };
    chosen = b;
  } else {
    return { reason: "No amount found in the email. Enter the transaction amount from the receipt." };
  }
  return chosen !== null && chosen > 0 ? { cents: chosen } : { reason: "The transaction amount could not be read. Check the receipt and enter the amount." };
}

const lines = (body: string) => body.split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);

/** The non-empty line directly above the first line equal to `heading` (the operator/merchant sitting above its type label). */
function lineAbove(body: string, heading: RegExp): string | undefined {
  const all = lines(body);
  const index = all.findIndex((l) => heading.test(l));
  return index > 0 && all[index - 1].length <= 60 ? all[index - 1] : undefined;
}

/** In the receipt header the merchant sits on the line directly above the timestamp line. */
function lineAboveDate(body: string): string | undefined {
  const all = lines(body);
  const index = all.findIndex((l) => DAY_FIRST_ONE.test(l) || MONTH_FIRST_ONE.test(l));
  return index > 1 ? all[index - 2] : undefined; // [merchant] [type] [timestamp]
}

// Tax and government billers read better as their own name ("PITB Token Tax"), not "<name> bill".
export const TAX_OR_GOVERNMENT = /\b(?:tax|fbr|revenue|government|govt|pitb|excise)\b/i;

/** The biller as the app names it: whitespace tidied, "Invoice/Voucher" aggregator suffixes dropped, the FBR's usual short name. */
export function billerName(raw: string | undefined): string | undefined {
  const name = raw?.replace(/\s+/g, " ").trim().replace(/\s+(?:invoice|voucher)(?:\s*\/\s*(?:invoice|voucher))?$/i, "");
  if (!name) return undefined;
  return /^federal board of revenue$/i.test(name) ? "FBR" : name;
}

/** "PTCL" -> "PTCL bill"; tax/government billers and aggregators that already say bill keep their name; the FBR gets its usual short name. */
function billPaidVendor(subjectText: string, bodyText: string): string | undefined {
  if (CHALLAN_SUBJECT.test(subjectText)) return "Traffic challan";
  const name = billerName(subjectText.match(BILL_PAID_SUBJECT)?.[1]
    ?? bodyText.match(/Destination Acc\. Title\s+(.+?)(?:\n|$)/i)?.[1]);
  if (!name) return undefined;
  return name === "FBR" || TAX_OR_GOVERNMENT.test(name) || /bill/i.test(name) ? name : name + " bill";
}

/** "Refund: <merchant>", the merchant from the subject (the body's Merchant Details as a fallback). */
function refundVendor(subjectText: string, bodyText: string): string | undefined {
  const merchant = (subjectText.match(REFUND_SUBJECT)?.[1] ?? bodyText.match(MERCHANT_DETAILS_VALUE)?.[1])?.replace(/\s+/g, " ").trim();
  return merchant ? "Refund: " + merchant : undefined;
}

/**
 * The category a kind starts with before the user's own rules and keyword rules get a say:
 * money moving between people and returned money is "Transfers", taxes and government fees are
 * left for the user ("Uncategorized"), traffic challans and vehicle token tax are "Transport",
 * every other bill is "Utilities". Undefined means "let the keyword rules decide".
 */
export function defaultCategoryFor(parsed: Pick<ParsedTransaction, "kind" | "vendorRaw">): string | undefined {
  switch (parsed.kind) {
    case "sent": case "got": case "reversal": case "withdrawal": case "refund": return "Transfers";
    case "bill_paid":
      if (/challan|token tax/i.test(parsed.vendorRaw)) return "Transport";
      return TAX_OR_GOVERNMENT.test(parsed.vendorRaw) ? "Uncategorized" : "Utilities";
    default: return undefined;
  }
}

function vendorFor(kind: NayaPayEmailKind, email: GmailMessage, amountIndex: number): string | undefined {
  const { subject, bodyText } = email;
  const subjectText = cleanSubject(subject);
  if (kind === "sent" || kind === "got") {
    const connector = kind === "sent" ? "to" : "from";
    const fromSubject = subjectText.match(new RegExp(`^You ${kind}${MONEY}\\s+${connector}\\s+(.+)$`, "i"))?.[3];
    if (fromSubject) return fromSubject;
    const titleLabel = kind === "sent" ? "Destination Acc\\. Title" : "Source Acc\\. Title";
    return bodyText.match(new RegExp(`${titleLabel}\\s+(.+?)(?:\\n|$)`, "i"))?.[1];
  }
  if (kind === "reversal") {
    const destination = bodyText.match(/\bsent\s+to\s+([\s\S]+?)\s+was\s+unsuccessful\b/i)?.[1]?.replace(/\s+/g, " ").trim();
    const isTopUp = /mobile top[ -]?up/i.test(`${subject} ${bodyText}`);
    if (destination) {
      // Preserve masked bank suffixes (e.g. -0001); remove mobile numbers.
      const name = destination.replace(/[-\s]+\+?\d[\d -]{6,}$/, "").trim();
      return `Reversal: ${isTopUp ? `${name} mobile top-up` : name}`;
    }
    // Newer layout: the operator or payee sits above a "Reversal" type line.
    const payee = lineAbove(bodyText, /^Reversal$/i);
    return payee ? `Reversal: ${isTopUp ? `${payee} mobile top-up` : payee}` : undefined;
  }
  if (kind === "bundle" || kind === "topup") {
    const product = bodyText.match(/\b([A-Za-z][A-Za-z &'-]*?\s+Mobile Top[ -]?Up)\b(?=\s+(?:[\d+]|[A-Za-z]*[xX*]))/i)?.[1]?.replace(/^.*?\bsuccessful\s+/i, "");
    if (product) return product;
    const operator = lineAbove(bodyText, kind === "bundle" ? /^Bundle subscribed$/i : /^Mobile Top[ -]?Up$/i);
    return operator ? `${operator} ${kind === "bundle" ? "Mobile Bundle" : "Mobile Top-Up"}` : undefined;
  }
  if (kind === "bill_paid") return billPaidVendor(subjectText, bodyText);
  if (kind === "refund") return refundVendor(subjectText, bodyText);
  if (kind === "mtag") return /\bM[ -]?Tag Recharge\b/i.test(bodyText) ? "M-Tag Recharge" : undefined;
  if (kind === "withdrawal") {
    const all = lines(bodyText);
    const at = all.findIndex((l) => /^Cash Withdrawal$/i.test(l));
    const next = at >= 0 ? all[at + 1] : undefined;
    const place = next && !DAY_FIRST_ONE.test(next) ? next : at > 0 ? all[at - 1] : all.find((l) => /^Bank Name\s/i.test(l))?.replace(/^Bank Name\s+/i, "");
    return place ? `Cash withdrawal: ${place.replace(/\s+/g, " ").trim()}` : undefined;
  }
  // spent: Merchant Details is authoritative and wins over boilerplate at/to text.
  return bodyText.match(MERCHANT_DETAILS_PATTERN)?.[1]
    ?? subjectText.match(new RegExp(`^You spent${MONEY}\\s+at\\s+(.+)$`, "i"))?.[3]
    ?? lineAboveDate(bodyText)
    ?? bodyText.slice(amountIndex).match(VENDOR_PATTERN)?.[1];
}

const REFUND_NO_AMOUNT = "Refund amount not in the email. Enter the refunded amount from your NayaPay wallet history.";

/**
 * A refund is money in from a merchant. Newer mails print "Total Amount Refunded Rs. N" in the
 * table (the sentence above it quotes the ORIGINAL charge, which is not the refund); when that
 * line is missing the row still exists, as a pending review with the merchant filled in and no amount.
 */
function parseRefund(email: GmailMessage): ParsedEmailResult {
  const vendorRaw = refundVendor(cleanSubject(email.subject), email.bodyText) ?? "Refund";
  const date = extractDate(email);
  const hint: QuarantineHint = { vendorRaw, direction: "in", kind: "refund", ...("date" in date ? { date: date.date } : {}) };
  const amount = amountOf(labelledMatch(email.bodyText, AMOUNT_LABEL.refund));
  if (amount && "tooPrecise" in amount) return { confidence: "low", reason: "The refund amount has more than two decimal places. Check your wallet history and enter the refunded amount in rupees.", hint };
  const cents = centsOf(amount);
  if (cents === null || cents <= 0) return { confidence: "low", reason: REFUND_NO_AMOUNT, hint };
  if ("reason" in date) return { confidence: "low", reason: date.reason, hint };
  return { confidence: "high", kind: "refund", amountCents: cents, direction: "in", date: date.date, ...("time" in date && date.time ? { time: date.time } : {}), vendorRaw };
}

export function parseNayaPayEmail(email: GmailMessage): ParsedEmailResult {
  const kind = classifyNayaPaySubject(email.subject);
  if (!kind) return { confidence: "low", reason: "Unrecognised email layout: the subject does not match a supported NayaPay transaction." };
  if (kind === "failed") return { confidence: "skip", code: "failed_transaction", reason: "A failed or declined attempt: no money moved, so there is nothing to record." };
  // The notice itself is read by parseBillNotice.ts (it feeds the Bills page, never a transaction).
  if (kind === "bill") return { confidence: "skip", code: "bill_notice", reason: "A bill-ready notice, not a payment: nothing was paid yet." };
  if (kind === "authorization") return { confidence: "low", reason: "Card authorizations carry no amount and are stored separately." };
  if (kind === "refund") return parseRefund(email);
  // Scope tightening: a matching subject with no money anywhere is a promo or
  // security notice ("You got 20% cashback", "Your card was reversed"), not a receipt.
  if (!MONEY_TOKEN.test(`${email.subject}\n${email.bodyText}`)) {
    return { confidence: "skip", code: "no_money_token", reason: "The subject matches a transaction phrase but the email contains no amount, so it is not a receipt." };
  }

  const amount = resolveAmount(kind, email);
  if ("reason" in amount) return { confidence: "low", reason: amount.reason };

  const amountAt = labelledMatch(email.bodyText, AMOUNT_LABEL[kind]);
  const vendorRaw = vendorFor(kind, email, (amountAt?.index ?? 0) + (amountAt?.[0].length ?? 0))?.replace(/\s+/g, " ").trim();
  if (!vendorRaw) return { confidence: "low", reason: "No vendor found in this email layout. Enter the merchant or recipient from the receipt." };

  const date = extractDate(email);
  if ("reason" in date) return { confidence: "low", reason: date.reason };
  return { confidence: "high", kind, amountCents: amount.cents, direction: kind === "got" || kind === "reversal" ? "in" : "out", date: date.date, ...("time" in date && date.time ? { time: date.time } : {}), vendorRaw };
}
