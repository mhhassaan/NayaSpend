// Upload a statement: the pure parts. The checks that run in the browser before any request (same rules as the server's
// parser: backend/src/adapters/statementAdapter.ts), the shapes the API answers with, and the words for each situation.

export const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ["text/csv", "text/plain", "application/vnd.ms-excel"];

/* ---------- API shapes (POST /statements?dryRun=1, POST /statements, DELETE /statements/:fileRef) ---------- */
export type RowOutcome = "new" | "matched" | "already" | "unreadable";
export type PreviewRow = {
  rowIndex: number;
  outcome: RowOutcome;
  date?: string;
  vendor?: string;
  amountCents?: number;
  reason?: string;
  excerpt?: string;
  email?: { vendor: string; date: string; logoFileId: string | null };
};
export type Counts = { total: number; added: number; matched: number; alreadyThere: number; needsReview: number };
export type Preview = { fileRef: string; outcome: string; counts: Counts; from: string | null; to: string | null; spentCents: number; gotCents: number; rows: PreviewRow[] };
export type UploadResult = Counts & { fileRef: string; outcome: string; message?: string };
export type UndoResult = { fileRef: string; removed: number; kept: number; pairsReset: number };

/* ---------- filters: the four counts ---------- */
export type Filter = "all" | "new" | "email" | "dup" | "error";
export const FILTERS: { k: Exclude<Filter, "all">; label: string; tone: "good" | "violet" | "muted" | "bad"; explain: string }[] = [
  { k: "new", label: "New", tone: "good", explain: "Not in NayaSpend yet. Will be added." },
  { k: "email", label: "Already from email", tone: "violet", explain: "Same amount and day as a NayaPay email. Added, then you choose in Dedup Review." },
  { k: "dup", label: "Already added", tone: "muted", explain: "Already in NayaSpend from an earlier upload. Skipped." },
  { k: "error", label: "Problems", tone: "bad", explain: "We couldn't read these. Saved in Needs review." },
];
const OF: Record<Exclude<Filter, "all">, RowOutcome> = { new: "new", email: "matched", dup: "already", error: "unreadable" };
export const rowsFor = (rows: PreviewRow[], f: Filter) => (f === "all" ? rows : rows.filter((r) => r.outcome === OF[f]));
export const countOf = (c: Counts, k: Exclude<Filter, "all">) => ({ new: c.added - c.matched, email: c.matched, dup: c.alreadyThere, error: c.needsReview })[k];

/* ---------- words ---------- */
export const n = (x: number) => x.toLocaleString("en-US");
export const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;
export const bytes = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);
export const rs = (cents: number) => {
  const r = Math.abs(cents) / 100;
  return "Rs. " + (Math.abs(cents) % 100 ? r.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : r.toLocaleString("en-US"));
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const short = (iso: string) => { const [, m, d] = iso.split("-").map(Number); return `${d} ${MON[m - 1]}`; };
export const long = (iso: string) => `${DOW[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${short(iso)}`;
export const range = (from: string | null, to: string | null) => (!from || !to ? "" : from === to ? short(from) : `${short(from)} to ${short(to)}`);

/** Rows added to the ledger by pressing Add: new rows and rows that match an email (they wait in Dedup Review). */
export const willAdd = (c: Counts) => c.added;

export type Tone = "good" | "violet" | "amber" | "muted";
/** The one-line outcome shown in the header. `mark` is the part that is highlighted. */
export function outcomeSentence(c: Counts): { lead: string; mark: string; tail: string; tone: Tone } {
  const fresh = c.added - c.matched;
  if (c.total > 0 && c.alreadyThere === c.total) return { lead: "You have", mark: "already added", tail: "this exact file. Nothing in it is new.", tone: "violet" };
  if (c.added === 0 && c.needsReview === 0) return { lead: "", mark: "Nothing new", tail: "in this file.", tone: "muted" };
  const bits: string[] = [];
  if (c.matched) bits.push(`${n(c.matched)} ${c.matched === 1 ? "was" : "were"} already captured from emails`);
  if (c.alreadyThere) bits.push(`${n(c.alreadyThere)} already added`);
  if (c.needsReview) bits.push(`${n(c.needsReview)} can't be read`);
  if (fresh === 0 && c.matched) return { lead: "Every readable row here was", mark: "already captured from emails", tail: bits.length > 1 ? `· ${bits.slice(1).join(" · ")}` : "", tone: "violet" };
  return { lead: "This file adds", mark: plural(fresh, "new transaction", "new transactions"), tail: bits.length ? `· ${bits.join(" · ")}` : "", tone: "good" };
}

/* ---------- checks before any request ---------- */
export type Problem = { code: "type" | "empty" | "big" | "columns" | "norows" | "read" | "server"; title: string; body: string; fix: string };

const DATE_H = /date|timestamp/i, VEND_H = /desc|memo|vendor|merchant/i, AMT_H = /amount|debit|credit/i;

/** A small CSV reader: quoted fields, doubled quotes, line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const endRow = () => { row.push(field); field = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; endRow(); }
    else field += c;
  }
  endRow();
  return rows;
}

export type Reading = { headers: string[]; recognised: boolean; rows: number };
/** Find the heading line the way the server does (NayaPay puts about ten lines of account summary first) and count the rows under it. */
export function readStatement(text: string): Reading {
  const lines = text.split(/\r?\n/);
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].split(",").map((x) => x.trim());
    if (f.some((x) => DATE_H.test(x)) && f.some((x) => VEND_H.test(x)) && f.some((x) => AMT_H.test(x))) { at = i; break; }
  }
  const table = parseCsv(at <= 0 ? text : lines.slice(at).join("\n"));
  const headers = (table[0] ?? []).map((h) => h.trim());
  return { headers, recognised: at >= 0, rows: Math.max(0, table.length - 1) };
}

export const isCsvName = (file: { name: string; type: string }) => file.name.toLowerCase().endsWith(".csv") || ACCEPTED_TYPES.includes(file.type);

/** Blob.text() where there is one, a FileReader where there is not (older browsers, jsdom). */
const readText = (file: File): Promise<string> =>
  typeof file.text === "function" ? file.text() : new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsText(file); });

/** The instant check. Returns a Problem to show, or the file's reading when it looks fine. */
export async function checkFile(file: File): Promise<{ problem: Problem } | { reading: Reading }> {
  const ext = (file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "file").toUpperCase();
  if (!isCsvName(file)) return { problem: { code: "type", title: "That isn't a CSV file", body: `"${file.name}" is a ${ext} file. NayaSpend reads the CSV that NayaPay lets you export, not PDFs or spreadsheets.`, fix: "In the NayaPay app, open your statement and export it as CSV." } };
  if (file.size === 0) return { problem: { code: "empty", title: "This file is empty", body: `"${file.name}" has nothing in it. The export may have failed.`, fix: "Export the statement again and choose the new file." } };
  if (file.size > MAX_BYTES) return { problem: { code: "big", title: "This file is too big", body: `"${file.name}" is ${bytes(file.size)}. The limit is 5 MB.`, fix: "Export a shorter date range, for example one or two months, and upload the pieces one by one." } };
  let text: string;
  try { text = await readText(file); } catch { return { problem: { code: "read", title: "We couldn't read this file", body: "The browser could not open it.", fix: "Choose the file again." } }; }
  if (!text.trim()) return { problem: { code: "empty", title: "This file is empty", body: `"${file.name}" has nothing in it. The export may have failed.`, fix: "Export the statement again and choose the new file." } };
  const reading = readStatement(text);
  if (!reading.recognised) {
    const heads = reading.headers.slice(0, 6).map((h) => `"${h}"`).join(", ");
    return { problem: { code: "columns", title: "We couldn't find the columns we need", body: `We look for a date, a description and an amount. This file has: ${heads || "no headings"}.`, fix: "Upload the original CSV from NayaPay without editing the headings." } };
  }
  if (reading.rows === 0) return { problem: { code: "norows", title: "There are no transactions in this file", body: "The headings are there but there are no rows under them.", fix: "Export a date range that has transactions in it." } };
  return { reading };
}
