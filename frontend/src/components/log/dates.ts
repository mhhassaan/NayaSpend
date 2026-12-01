// Small date helpers for the Log a transaction page. Dates are plain "YYYY-MM-DD" strings, local to the person.
const U = (s: string) => Date.parse(`${s}T00:00:00Z`);
const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const addDays = (s: string, n: number) => new Date(U(s) + n * 86400000).toISOString().slice(0, 10);
export const diff = (a: string, b: string) => Math.round((U(a) - U(b)) / 86400000);
/** "28 Nov" */
export const dshortOf = (s: string) => `${+s.slice(8, 10)} ${MONTHS[+s.slice(5, 7) - 1]}`;
/** "Today", "Yesterday" or "28 Nov". */
export function relDay(s: string, today: string): string {
  if (s === today) return "Today";
  if (s === addDays(today, -1)) return "Yesterday";
  return dshortOf(s);
}
