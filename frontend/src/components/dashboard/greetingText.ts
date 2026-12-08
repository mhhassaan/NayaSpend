import type { Bill } from "../../types/transaction";
import { daysIn, dueThisMonth, monthName } from "./model";

// The one-line greeting at the top of the dashboard (decided 2026-11-27, round 12f/12g):
// a hello with the person's name, then one plain sentence with one highlighted figure,
// ending with an emoji chosen by the money situation. See docs/DESIGN-DECISIONS.md.

export type Tone = "accent" | "good" | "warn" | "bill" | "muted";
export type Greeting = { hello: string; name: string | null; pre: string; fx: string; post: string; tone: Tone; emoji: string };

/** Whole rupees with grouping, for sentences ("Rs. 4,569"). */
export const rupees = (cents: number) => `Rs. ${Math.round(cents / 100).toLocaleString("en")}`;

export function helloFor(hour: number): { lead: string; question: boolean } {
  if (hour < 5) return { lead: "Still up", question: true };
  if (hour < 12) return { lead: "Good morning", question: false };
  if (hour < 17) return { lead: "Good afternoon", question: false };
  if (hour < 22) return { lead: "Good evening", question: false };
  return { lead: "Good night", question: false };
}

export const firstName = (displayName: string | undefined | null) => (displayName ?? "").trim().split(/\s+/)[0] || null;

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

export function greetingFor(input: {
  hour: number;
  displayName?: string | null;
  month: string; // the month being viewed, YYYY-MM
  isCurrent: boolean;
  today: string; // YYYY-MM-DD (UTC, like the rest of the dashboard)
  spentCents: number;
  budget: number | null; // sum of monthly category plans, or null when none are set
  budgetSpent: number; // spending in the categories that have a plan
  bills?: Bill[];
  /** Bills and subscriptions still due this month, in cents. Defaults to the bills alone. */
  comingCents?: number;
}): Greeting {
  const { lead, question } = helloFor(input.hour);
  const name = firstName(input.displayName);
  const hello = `${lead}${name ? `, ${name}` : ""}${question ? "?" : "."}`;
  const base = { hello, name };
  const mon = monthName(input.month);

  if (!input.isCurrent) {
    if (input.budget === null) return { ...base, pre: "You spent ", fx: rupees(input.spentCents), post: ` in ${mon}.`, tone: "muted", emoji: "🗓️" };
    const left = input.budget - input.budgetSpent;
    const under = left >= 0;
    return { ...base, pre: `${mon} ended `, fx: `${rupees(Math.abs(left))} ${under ? "under" : "over"}`, post: " your plan.", tone: under ? "good" : "warn", emoji: under ? "🎉" : "📉" };
  }

  if (input.budget === null) return { ...base, pre: "You’ve spent ", fx: rupees(input.spentCents), post: " so far this month.", tone: "muted", emoji: "👀" };
  // The same "left to spend after bills" figure the dashboard's stat section shows.
  const coming = input.comingCents ?? dueThisMonth({ today: input.today, month: input.month, bills: input.bills }).totalCents;
  const left = input.budget - input.budgetSpent - coming;
  if (left < 0) return { ...base, pre: "You’re ", fx: `${rupees(-left)} over`, post: " your plan this month.", tone: "warn", emoji: "🫣" };

  const soon = [...(input.bills ?? [])]
    .map((b) => ({ b, d: dayDiff(input.today, b.nextDueDate) }))
    .filter((x) => x.d >= 0 && x.d <= 2)
    .sort((a, b) => a.d - b.d)[0];
  if (soon) {
    const when = soon.d === 0 ? "today" : soon.d === 1 ? "tomorrow" : `in ${soon.d} days`;
    return { ...base, pre: `Your ${soon.b.vendor} bill of `, fx: rupees(soon.b.expectedAmount), post: ` is due ${when}.`, tone: "bill", emoji: "🧾" };
  }

  if (left < input.budget * 0.1) {
    const daysLeft = daysIn(input.month) - Number(input.today.slice(8, 10)) + 1;
    const span = daysLeft <= 1 ? " for today." : ` for the last ${daysLeft} days.`;
    return { ...base, pre: "You have ", fx: `${rupees(left)} left`, post: span, tone: "accent", emoji: "⏳" };
  }
  return { ...base, pre: "You have ", fx: `${rupees(left)} left`, post: ", and you’re on track.", tone: "good", emoji: "🌿" };
}
