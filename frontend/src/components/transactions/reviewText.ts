// Pure text helpers for the review card: tidy an email for reading, guess money in / out, and guess who it was with.
// Display and prefill only; nothing here is stored.

/** Reading copy of an email: one line break between lines, trimmed, markup leftovers gone, no leading "NayaPay Email" banner. Real words are never dropped. */
export function cleanEmailText(text: string): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/<!--|-->/g, "").trim())
    .filter((l) => l && !/^>+$/.test(l));
  if (lines.length && /^nayapay\s+email$/i.test(lines[0])) lines.shift();
  return lines.join("\n");
}

const IN_WORDS = "got|received|reversed|refund(?:ed)?|cashback|added to your wallet";
const OUT_WORDS = "spent|sent|paid|charged|topped up|recharged|subscribed|card authorization";
const LEAD = String.raw`(?:\b[A-Za-z]+\s+)?`;
const IN_RE = new RegExp(`${LEAD}\\b(?:${IN_WORDS})\\b`, "i");
const OUT_RE = new RegExp(`${LEAD}\\b(?:${OUT_WORDS})\\b`, "i");

export type Guess = { dir: "in" | "out"; quote: string } | null;

/** Money in or out, from the wording of the email. The first cue in the subject wins, then the body. `null` when nothing says. */
export function guessDirection(subject: string, body: string): Guess {
  for (const text of [subject, body]) {
    const i = IN_RE.exec(text), o = OUT_RE.exec(text);
    if (!i && !o) continue;
    const useIn = !!i && (!o || i.index <= o.index);
    const m = (useIn ? i : o) as RegExpExecArray;
    const quote = m[0].trim();
    return { dir: useIn ? "in" : "out", quote: quote.charAt(0).toUpperCase() + quote.slice(1) };
  }
  return null;
}

const WHO_RE = /\b(?:from|to|at|for)\s+([^\n.,;]+?)(?=\s+(?:on|via|using|with|ref|reference|at)\b|\s+(?:rs|pkr)\b|\s+\d|[.,;\n]|$)/gi;
const NOT_WHO = /^(?:using|your|the|you|a|an|my|nayapay|this|that)\b/i;

/** The merchant or person named in an email subject or body: "from Ariba Faryad", "at Dawaai". Empty when it isn't clear. */
export function guessWho(subject: string, body: string): string {
  for (const text of [subject, body]) {
    for (const m of text.matchAll(WHO_RE)) {
      const who = m[1].trim().replace(/\s+/g, " ");
      if (who && who.length <= 60 && !NOT_WHO.test(who) && !/^\d/.test(who)) return who;
    }
  }
  return "";
}

/** A sender address ("NayaPay <service@nayapay.com>") or the importer's placeholder is not a name worth showing or keeping. */
export const isSenderLike = (v: string) => /@|<.*>/.test(v) || /^\(unrecognized\)$/i.test(v.trim());
