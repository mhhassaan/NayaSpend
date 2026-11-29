// Small formatting helpers shared by the alert emails. All dates are UTC, the same
// clock the cron triggers and budget months use.

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/** Whole rupees with grouping ("Rs. 24,200"), matching the web app's `rupees`. Amounts are stored in cents. */
export function rupees(cents: number): string {
  return `Rs. ${Math.round(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/** "ha***@gmail.com": enough to recognise the account, not enough to leak it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

/** "Mon 1 Dec, 14:20 UTC", or "never" for a missing/invalid timestamp. */
export function formatWhen(iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "never";
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${DAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}, ${hh}:${mm} UTC`;
}

/** "3 h ago" / "2 days ago", or "never". */
export function agoText(iso: string | null | undefined, now: number): string {
  const time = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(time)) return "never";
  const ms = Math.max(0, now - time);
  if (ms < MS_PER_HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min ago`;
  if (ms < 48 * MS_PER_HOUR) return `${Math.round(ms / MS_PER_HOUR)} h ago`;
  return `${Math.round(ms / MS_PER_DAY)} days ago`;
}

/** "Mon 1 Dec, in 2 days" / "today" / "tomorrow", from a YYYY-MM-DD due date. */
export function dueText(dueDate: string, now: number): string {
  const due = Date.parse(dueDate);
  if (Number.isNaN(due)) return dueDate;
  const d = new Date(due);
  const label = `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const today = new Date(now);
  const days = Math.round((due - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / MS_PER_DAY);
  if (days <= 0) return `${label}, today`;
  if (days === 1) return `${label}, tomorrow`;
  return `${label}, in ${days} days`;
}

/** Days remaining in the current UTC month after today. */
export function daysLeftInMonth(now: number): number {
  const d = new Date(now);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return last - d.getUTCDate();
}
