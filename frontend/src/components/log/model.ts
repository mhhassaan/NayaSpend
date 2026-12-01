import type { Transaction } from "../../types/transaction";
import { live, nameOf } from "../transactions/model";
import { diff, dshortOf } from "./dates";

// Pure helpers for the Log a transaction page (draft L1 "Amount first"). No React in here.

export type Dir = "in" | "out";

/* ---------- the amount ---------- */
/** Keeps what an amount can contain while typing: digits, a point, commas and a k. */
export const cleanAmount = (raw: string) => raw.replace(/[^0-9.,kK]/g, "");

/** "1,250", "850.50", "1.5k", "Rs 800" to paisa. null when it is not a usable amount (empty, zero, too long, junk). */
export function parseAmount(text: string): number | null {
  let t = text.trim().toLowerCase().replace(/^(rs\.?|pkr)\s*/, "").replace(/,/g, "");
  if (!t) return null;
  let mul = 1;
  if (t.endsWith("k")) { mul = 1000; t = t.slice(0, -1); }
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const v = Math.round(Number.parseFloat(t) * mul * 100);
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** The number alone for the field after you leave it: "1,500" or "850.50". */
export const amountText = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });

export const rs = (cents: number) => `Rs. ${amountText(Math.abs(cents))}`;

/* ---------- the form ---------- */
export type Form = { dir: Dir; amount: string; vendor: string; date: string; cat: string; okDup: string };
export type Touched = { amount: boolean; vendor: boolean };
export const blankForm = (date: string, dir: Dir = "out"): Form => ({ dir, amount: "", vendor: "", date, cat: "", okDup: "" });
export const MAX_NAME = 200;
export const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export type Msgs = { amount: string; vendor: string; date: string };
/** One message per field, only after the person has left it (or pressed Log). A shown message clears the moment it is fixed. */
export function messages(f: Form, t: Touched, submitted: boolean): Msgs {
  const m: Msgs = { amount: "", vendor: "", date: "" };
  if (t.amount || submitted) {
    const raw = f.amount.trim();
    if (!raw) m.amount = "Enter how much it was.";
    else if (parseAmount(f.amount) === null) {
      m.amount = /^0+(\.0*)?$/.test(raw.replace(/,/g, "")) ? "The amount must be more than zero." : "That doesn't look like an amount. Try 1,250 or 850.50.";
    }
  }
  if ((t.vendor || submitted) && !f.vendor.trim()) m.vendor = "Say who it was for. Even \"Cash\" works.";
  if (f.vendor.length > MAX_NAME) m.vendor = "Keep the name under 200 characters.";
  if (!validDate(f.date)) m.date = "Choose a date.";
  return m;
}
export const isValid = (f: Form) => parseAmount(f.amount) !== null && !!f.vendor.trim() && f.vendor.length <= MAX_NAME && validDate(f.date);

/* ---------- history: the places you have paid before ---------- */
export type Place = { key: string; vendor: string; n: number; cents: number; date: string; category: string; dir: Dir; manual: boolean; logoFileId: string | null };

/** Merchants from emails and typed entries (statement lines are too messy to suggest). The newest row decides the details. */
export function buildPlaces(rows: Transaction[] | undefined): Place[] {
  const by = new Map<string, Place & { latestId: number }>();
  for (const t of rows ?? []) {
    if (!live(t) || t.source === "statement_import") continue;
    const vendor = nameOf(t).trim();
    if (!vendor || vendor === "(unrecognized)") continue;
    const key = vendor.toLowerCase();
    const cur = by.get(key);
    const newer = !cur || t.date > cur.date || (t.date === cur.date && t.id > cur.latestId);
    const place = cur ?? { key, vendor, n: 0, cents: 0, date: "", category: "", dir: "out" as Dir, manual: false, logoFileId: null, latestId: 0 };
    place.n += 1;
    if (newer) Object.assign(place, { vendor, cents: Math.abs(t.amount), date: t.date, category: t.category, dir: t.amount < 0 ? "out" : "in", manual: t.source === "manual_missed", latestId: t.id });
    if (t.logoFileId && !place.logoFileId) place.logoFileId = t.logoFileId;
    by.set(key, place);
  }
  return [...by.values()].map((p) => { const { latestId, ...rest } = p; void latestId; return rest; });
}

/** Up to five names that contain what was typed: names that start with it first, then the most used. */
export function suggest(places: Place[], q: string): Place[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  return places
    .filter((p) => p.key.includes(s) && p.key !== s)
    .sort((a, b) => Number(!a.key.startsWith(s)) - Number(!b.key.startsWith(s)) || b.n - a.n || b.date.localeCompare(a.date))
    .slice(0, 5);
}

/** Places you typed yourself, the ones you use most, for one-tap logging. */
export const usualPlaces = (places: Place[], n = 6) =>
  places.filter((p) => p.manual).sort((a, b) => b.n - a.n || b.date.localeCompare(a.date)).slice(0, n);

/** The category this name had last time, if there is one worth reusing. Nothing otherwise: we never invent a guess. */
export function guessCategory(places: Place[], vendor: string): { category: string; why: string } | null {
  const v = vendor.trim().toLowerCase();
  if (!v) return null;
  const hit = places.find((p) => p.key === v && p.category && p.category !== "Uncategorized");
  return hit ? { category: hit.category, why: `You filed ${hit.vendor} under ${hit.category} before` } : null;
}

/* ---------- the look-alike check ---------- */
const bigrams = (s: string) => {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
};
/** Dice similarity of two names (0 to 1), the same rule the server uses to pair an email with a statement row. */
export function dice(a: string, b: string): number {
  a = a.toLowerCase().trim();
  b = b.toLowerCase().trim();
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let hit = 0;
  A.forEach((c, g) => { if (B.has(g)) hit += Math.min(c, B.get(g)!); });
  return (2 * hit) / (a.length - 1 + b.length - 1);
}
const similar = (existing: string, typed: string) => {
  const e = existing.toLowerCase().replace(/^paid to /, ""), t = typed.trim().toLowerCase();
  return e.includes(t) || t.includes(e) || dice(e, t) >= 0.4;
};

/** What you logged during this visit, in the shape the look-alike check needs. */
export type Logged = { vendor: string; cents: number; dir: Dir; date: string };
export type Look =
  | { kind: "mine"; vendor: string; cents: number; key: string }
  | { kind: Transaction["source"]; vendor: string; cents: number; date: string; key: string };

export const lookKey = (f: Form) => `${parseAmount(f.amount)}|${f.date}|${f.dir}|${f.vendor.trim().toLowerCase()}`;

/**
 * Do we already have this? Same amount, the same way (in or out), within 3 days (the server's own pairing window) and a
 * similar name; or the very same entry logged moments ago. Never shown once "log anyway" was chosen for this exact entry.
 */
export function lookAlike(f: Form, rows: Transaction[] | undefined, visit: Logged[]): Look | null {
  const cents = parseAmount(f.amount);
  const name = f.vendor.trim();
  if (!cents || !name || !validDate(f.date)) return null;
  const key = lookKey(f);
  if (f.okDup === key) return null;
  const mine = visit.find((x) => x.cents === cents && x.dir === f.dir && x.date === f.date && x.vendor.trim().toLowerCase() === name.toLowerCase());
  if (mine) return { kind: "mine", vendor: mine.vendor, cents, key };
  const hit = (rows ?? [])
    .filter((t) => live(t) && Math.abs(t.amount) === cents && (t.amount < 0) === (f.dir === "out") && Math.abs(diff(t.date, f.date)) <= 3 && similar(nameOf(t), name))
    .sort((a, b) => dice(nameOf(b), name) - dice(nameOf(a), name) || Math.abs(diff(a.date, f.date)) - Math.abs(diff(b.date, f.date)))[0];
  return hit ? { kind: hit.source, vendor: nameOf(hit).split("|")[0].trim(), cents, date: hit.date, key } : null;
}

export function lookText(l: Look): string {
  if (l.kind === "mine") return `You logged ${rs(l.cents)} for ${l.vendor} a moment ago. Log it again only if you paid twice.`;
  const where = l.kind === "gmail_email" ? "captured from a NayaPay email" : l.kind === "statement_import" ? "added from a statement" : "logged by you";
  return `Looks like this was already ${where} on ${dshortOf(l.date)}: ${l.vendor}, ${rs(l.cents)}.`;
}
