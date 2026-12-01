import type { GmailMessage } from "./gmailClient";
import { classifyNayaPaySubject, type NayaPayEmailKind } from "./parseNayaPayEmail";

/**
 * The one rule for "is this NayaPay mail we should look at", used by backfill
 * and the live sweep alike, so the same email never gets different outcomes
 * depending on which path found it.
 */
export type ScopeSkipReason = "sender_not_nayapay" | "sender_not_authenticated" | "unmatched_subject";
export type ScopeDecision = { inScope: true; kind: NayaPayEmailKind } | { inScope: false; reason: ScopeSkipReason };

/** The address in a From header: the last <...> if present, else the bare value. */
export function senderAddress(from: string): string | null {
  const bracketed = [...from.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)].pop()?.[1];
  const candidate = (bracketed ?? from.trim()).toLowerCase();
  return /^[^<>\s@]+@[^<>\s@]+$/.test(candidate) ? candidate : null;
}

/** nayapay.com or any subdomain of it (service@mail.nayapay.com), never a lookalike (nayapay.com.evil.io). */
export function isNayaPaySender(from: string): boolean {
  const domain = senderAddress(from)?.split("@")[1];
  return !!domain && (domain === "nayapay.com" || domain.endsWith(".nayapay.com"));
}

const DKIM_PASS_FOR_NAYAPAY = /\bdkim=pass\b[^;]*\bheader\.(?:i|d)=@?(?:[\w.-]*\.)?nayapay\.com\b/i;
const DMARC_PASS_FOR_NAYAPAY = /\bdmarc=pass\b[^;]*\bheader\.from=(?:[\w.-]*\.)?nayapay\.com\b/i;

/**
 * Gmail's own verdict on the sender. When the header is present, a forged
 * From (dkim=fail, or a pass for some other domain) is rejected. When it is
 * absent there is nothing to check: Gmail always writes it on received mail, so
 * absence only happens for fixtures and fakes.
 */
export function senderAuthenticated(authenticationResults: string | undefined): boolean {
  if (!authenticationResults?.trim()) return true;
  return DKIM_PASS_FOR_NAYAPAY.test(authenticationResults) || DMARC_PASS_FOR_NAYAPAY.test(authenticationResults);
}

export function decideScope(message: Pick<GmailMessage, "from" | "subject" | "authenticationResults">): ScopeDecision {
  if (!isNayaPaySender(message.from)) return { inScope: false, reason: "sender_not_nayapay" };
  if (!senderAuthenticated(message.authenticationResults)) return { inScope: false, reason: "sender_not_authenticated" };
  const kind = classifyNayaPaySubject(message.subject);
  return kind ? { inScope: true, kind } : { inScope: false, reason: "unmatched_subject" };
}

export function matchesNayaPayScope(message: GmailMessage): boolean {
  return decideScope(message).inScope;
}

/**
 * A stable census key for a subject: digits collapse to `#`, emoji and case
 * noise are dropped, so "You got Rs. 2,500 from X" and "...Rs. 900..." count as
 * one template shape without keeping amounts.
 */
export function subjectKey(subject: string): string {
  return subject
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}‍️]/gu, "")
    .replace(/\d[\d,.]*/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}
