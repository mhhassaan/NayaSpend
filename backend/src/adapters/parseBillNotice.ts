import type { GmailMessage } from "./gmailClient";
import { isValidLogoFileId } from "./nayapayLogo";
import { billerName, isBillReminderSubject } from "./parseNayaPayEmail";
import { karachiDateFromInternalDate } from "../utils/karachiDate";

// A NayaPay bill notice ("You've got a new bill from PTCL", "Your PTCL bill is due tomorrow") is not a
// transaction: nothing moved. It tells the Bills page who is billing, how much and by when. This reads
// exactly those three facts plus the biller's logo, and nothing else: the consumer number, consumer name
// and any other reference in the body are never read into the result, so they can never be stored.

export type BillNotice = {
  biller: string;
  amountCents: number;
  /** YYYY-MM-DD, as printed in the notice (or the day after the receive date for "due tomorrow"). */
  dueDate: string;
  logoFileId: string | null;
  receivedMs: number;
  /** A "due tomorrow" style reminder about a bill already announced (it confirms rather than announces). */
  reminder: boolean;
};

export type BillNoticeFailure = "no_biller" | "no_amount" | "bad_amount" | "amount_mismatch" | "no_due_date" | "due_date_mismatch" | "due_date_out_of_range";
export type BillNoticeResult = { ok: true; notice: BillNotice } | { ok: false; code: BillNoticeFailure; reason: string };

const FAILURE_TEXT: Record<BillNoticeFailure, string> = {
  no_biller: "The biller's name could not be read from the notice.",
  no_amount: "No bill amount found in the notice.",
  bad_amount: "The bill amount has more than two decimal places or is not a positive number.",
  amount_mismatch: "The notice shows two different amounts, so none was used.",
  no_due_date: "No due date found in the notice.",
  due_date_mismatch: "The notice shows two different due dates, so none was used.",
  due_date_out_of_range: "The due date is implausible for a notice received on this day.",
};
const fail = (code: BillNoticeFailure): BillNoticeResult => ({ ok: false, code, reason: FAILURE_TEXT[code] });

const TRAILING_SYMBOLS = /[\s\p{Extended_Pictographic}\p{Emoji_Modifier}‍️]+$/u;
const MAX_BILLER_LENGTH = 80;

/* ---------- biller ---------- */
function tidyBiller(raw: string | undefined): string | undefined {
  const name = billerName(raw?.replace(TRAILING_SYMBOLS, "").replace(/[\s.!:,;]+$/, ""));
  return name && name.length <= MAX_BILLER_LENGTH ? name : undefined;
}

const lines = (body: string) => body.split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);

function billerOf(subject: string, body: string): string | undefined {
  const cleaned = subject.replace(TRAILING_SYMBOLS, "").trim();
  const fromSubject = cleaned.match(/\bbill from\s+(.+)$/i)?.[1] ?? cleaned.match(/^\s*Your\s+(.+?)\s+bill\s+is\s+due\b/i)?.[1];
  const named = tidyBiller(fromSubject);
  if (named) return named;
  // "Your bill from PTCL for Rs. 5,890" / "PTCL bill of Rs. 5,890 is here!"
  const fromSentence = body.match(/\bbill from\s+(.+?)\s+(?:for|of)\s+(?:Rs\.?|PKR)\s*\d/i)?.[1]
    ?? body.match(/(?:^|\n)\s*(?:Your\s+)?(.+?)\s+bill of\s+(?:Rs\.?|PKR)\s*\d/i)?.[1];
  const fromBody = tidyBiller(fromSentence);
  if (fromBody) return fromBody;
  // The payee block above "BILLING DETAILS": "<Biller>" then "<biller>@nayapay".
  const all = lines(body);
  const at = all.findIndex((l) => /^BILLING DETAILS$/i.test(l));
  if (at >= 2 && /^[\w.-]+@nayapay$/i.test(all[at - 1])) return tidyBiller(all[at - 2]);
  return undefined;
}

/* ---------- amount ---------- */
type Cents = { cents: number } | "bad" | null;
function centsFrom(match: RegExpMatchArray | null): Cents {
  if (!match) return null;
  if ((match[2]?.length ?? 0) > 2) return "bad";
  const cents = Math.round(Number(`${match[1].replace(/,/g, "")}.${match[2] ?? "0"}`) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? { cents } : "bad";
}

const TABLE_AMOUNT = /\bAmount\s+(?:Rs\.?|PKR)\s*(\d[\d,]*)(?:\.(\d+))?/i;
const SENTENCE_AMOUNT = /\bbill\b[^.\n]{0,60}?\b(?:for|of)\s+(?:Rs\.?|PKR)\s*(\d[\d,]*)(?:\.(\d+))?/i;

function amountOf(body: string): { cents: number } | BillNoticeFailure {
  const table = centsFrom(body.match(TABLE_AMOUNT));
  const sentence = centsFrom(body.match(SENTENCE_AMOUNT));
  if (table === "bad" || sentence === "bad") return "bad_amount";
  if (table && sentence && table.cents !== sentence.cents) return "amount_mismatch";
  return table ?? sentence ?? "no_amount";
}

/* ---------- due date ---------- */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORD = String.raw`(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)`;
const SEP = String.raw`[\s./,-]+`;
const AT_START = String.raw`^\s*:?\s*`;
const DAY_MONTH_YEAR = new RegExp(`${AT_START}(\\d{1,2})(?:st|nd|rd|th)?${SEP}${MONTH_WORD}\\.?${SEP}(\\d{4}|\\d{2})\\b`, "i");
const MONTH_DAY_YEAR = new RegExp(`${AT_START}${MONTH_WORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i");
const ISO = new RegExp(`${AT_START}(\\d{4})-(\\d{2})-(\\d{2})\\b`);
const NUMERIC = new RegExp(`${AT_START}(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4})\\b`);

function realDate(year: number, month: number, day: number): string | null {
  const date = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}
const monthNumber = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const fullYear = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));

/** The calendar date written at the very start of `text`, in any format a Pakistani biller uses (day first when ambiguous), or null. */
export function dateAtStart(text: string): string | null {
  let m: RegExpMatchArray | null;
  if ((m = text.match(DAY_MONTH_YEAR))) return realDate(fullYear(m[3]), monthNumber(m[2]), Number(m[1]));
  if ((m = text.match(MONTH_DAY_YEAR))) return realDate(Number(m[3]), monthNumber(m[1]), Number(m[2]));
  if ((m = text.match(ISO))) return realDate(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = text.match(NUMERIC))) {
    const a = Number(m[1]), b = Number(m[2]);
    return b > 12 && a <= 12 ? realDate(Number(m[3]), a, b) : realDate(Number(m[3]), b, a);
  }
  return null;
}

const TABLE_DUE = /\bDue\s+Date\b\s*:?\s*([^\n]{0,40})/i;
const SENTENCE_DUE = /\bdue\s+(?:by|on|date\s*(?:is|:)?)\s*([^\n]{0,40})/i;
const DAY_MS = 86_400_000;
// A notice announces a bill that falls due soon; an annual tax can be up to a year out, and one just missed is still news.
const MAX_DAYS_BEFORE_RECEIVED = 60;
const MAX_DAYS_AFTER_RECEIVED = 400;

function dueDateOf(email: GmailMessage): string | BillNoticeFailure {
  const body = email.bodyText;
  const table = body.match(TABLE_DUE)?.[1];
  const sentence = body.match(SENTENCE_DUE)?.[1];
  const fromTable = table !== undefined ? dateAtStart(table) : null;
  const fromSentence = sentence !== undefined ? dateAtStart(sentence) : null;
  if (fromTable && fromSentence && fromTable !== fromSentence) return "due_date_mismatch";
  let due = fromTable ?? fromSentence;
  const received = karachiDateFromInternalDate(email.internalDate);
  if (!due && received) {
    // "Your PTCL bill is due tomorrow" with no printed date: counted from the day the reminder was sent.
    const text = `${email.subject}\n${body}`;
    const offset = /\bdue\s+tomorrow\b/i.test(text) ? 1 : /\bdue\s+today\b/i.test(text) ? 0 : null;
    if (offset !== null) due = new Date(Date.parse(`${received}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
  }
  if (!due) return "no_due_date";
  if (received) {
    const days = (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${received}T00:00:00Z`)) / DAY_MS;
    if (days < -MAX_DAYS_BEFORE_RECEIVED || days > MAX_DAYS_AFTER_RECEIVED) return "due_date_out_of_range";
  }
  return due;
}

/**
 * Biller, amount (Rs, commas, up to two decimals), due date and logo from a bill notice, or the reason it
 * cannot be read. The printed Amount and the amount in the sentence must agree, as must two printed due dates;
 * when they do not, nothing is guessed. Nothing else in the body is ever copied out.
 */
export function parseBillNotice(email: GmailMessage): BillNoticeResult {
  const biller = billerOf(email.subject, email.bodyText);
  if (!biller) return fail("no_biller");
  const amount = amountOf(email.bodyText);
  if (typeof amount === "string") return fail(amount);
  const due = dueDateOf(email);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return fail(due as BillNoticeFailure);
  const receivedMs = Number(email.internalDate);
  return {
    ok: true,
    notice: {
      biller, amountCents: amount.cents, dueDate: due,
      logoFileId: isValidLogoFileId(email.logoFileId) ? email.logoFileId : null,
      receivedMs: Number.isFinite(receivedMs) ? receivedMs : 0,
      reminder: isBillReminderSubject(email.subject),
    },
  };
}
