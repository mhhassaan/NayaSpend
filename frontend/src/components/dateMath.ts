// Calendar arithmetic for the DateField. Dates are plain "YYYY-MM-DD" strings, local to the person; all maths runs in UTC
// so a daylight-saving change can never move a day. Weeks start on Monday, like the Bills calendar.

const pad = (n: number) => String(n).padStart(2, "0");
const U = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Monday first. */
export const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(U(s)) === s;
export const addDays = (s: string, n: number) => iso(U(s) + n * 86400000);
export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
export const monthEnd = (s: string) => iso(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0));
/** The same day in another month, or that month's last day when it has no such day (31 Jan + 1 month = 28 Feb). */
export function addMonths(s: string, n: number): string {
  const idx = +s.slice(0, 4) * 12 + (+s.slice(5, 7) - 1) + n;
  const y = Math.floor(idx / 12), m = idx % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${pad(m + 1)}-${pad(Math.min(+s.slice(8, 10), last))}`;
}
/** 0 = Monday ... 6 = Sunday. */
export const weekdayIndex = (s: string) => (new Date(U(s)).getUTCDay() + 6) % 7;
export const clampDate = (s: string, min?: string, max?: string) => (min && s < min ? min : max && s > max ? max : s);

/** "Mon, 1 Dec 2026" */
export const longDate = (s: string) => `${DAYS[new Date(U(s)).getUTCDay()].slice(0, 3)}, ${+s.slice(8, 10)} ${MONTHS[+s.slice(5, 7) - 1].slice(0, 3)} ${s.slice(0, 4)}`;
/** "Mon, 1 Dec" */
export const shortDate = (s: string) => longDate(s).slice(0, -5);
/** "Monday, 1 December 2026", for screen readers. */
export const fullDate = (s: string) => `${DAYS[new Date(U(s)).getUTCDay()]}, ${+s.slice(8, 10)} ${MONTHS[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}`;
/** "December 2026" */
export const monthTitle = (s: string) => `${MONTHS[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}`;

/** The weeks of a month, Monday first. Days outside the month are null. */
export function monthWeeks(s: string): (string | null)[][] {
  const first = monthStart(s), last = monthEnd(s);
  const cells: (string | null)[] = Array.from({ length: weekdayIndex(first) }, () => null);
  for (let d = first; d <= last; d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
