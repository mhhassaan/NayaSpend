// The one place that turns an instant into a Karachi (UTC+5, no DST) calendar
// date. Receipts, quarantine rows, card authorizations and "today" all use it,
// so a late-evening email is never dated a day early.
export const KARACHI_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Karachi calendar date (YYYY-MM-DD) of an epoch-milliseconds instant, or null when it is not a valid instant. */
export function karachiDateFromMs(ms: number): string | null {
  if (!Number.isFinite(ms) || Math.abs(ms + KARACHI_OFFSET_MS) > 8.64e15) return null;
  return new Date(ms + KARACHI_OFFSET_MS).toISOString().slice(0, 10);
}

/** Same, for Gmail's internalDate string (epoch milliseconds). */
export function karachiDateFromInternalDate(internalDate: string | undefined): string | null {
  if (!internalDate) return null;
  return karachiDateFromMs(Number(internalDate));
}

/** The UTC instant (ISO) of a Karachi wall-clock date and "HH:MM" time, or null when either is not real. */
export function karachiInstant(date: string, time: string): string | null {
  const ms = Date.parse(`${date}T${time}:00Z`);
  if (!/^\d{2}:\d{2}$/.test(time) || !Number.isFinite(ms)) return null;
  return new Date(ms - KARACHI_OFFSET_MS).toISOString();
}

export function karachiToday(now = Date.now()): string {
  return karachiDateFromMs(now) ?? new Date(now).toISOString().slice(0, 10);
}

/** Whole days between two YYYY-MM-DD dates (absolute). */
export function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}
