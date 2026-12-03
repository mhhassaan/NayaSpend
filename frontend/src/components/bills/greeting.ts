import type { Bill } from "../../types/transaction";
import type { Greeting } from "../dashboard/greetingText";
import { sentence } from "../transactions/model";
import { diff, markedInfo, monthItems, parts, rel, rs, type Ctx } from "./model";

// The header one-liner of the Bills page: the same hello as the other pages (by hour and first name), then one true,
// kind sentence built from the bills already loaded. First match wins: past the date, due today, next within 14 days,
// all paid this month, nothing coming up, no bills yet.

type Say = { pre: string; fx: string; post: string; emoji: string; tone?: Greeting["tone"] };
const build = (hour: number, name: string | null | undefined, say: Say): Greeting => ({ ...sentence(hour, name, say), ...(say.tone ? { tone: say.tone } : {}) });

const SOON = 14;

export function billsGreeting(hour: number, name: string | null | undefined, bills: Bill[], ctx: Ctx): Greeting {
  if (!bills.length) return build(hour, name, { pre: "", fx: "No bills yet", post: ". Add one and we’ll nudge you before it’s due.", emoji: "🔔" });

  const open = bills.filter((b) => !markedInfo(b, ctx)).sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || a.id - b.id);
  const late = open.filter((b) => b.nextDueDate < ctx.today);
  if (late.length) {
    const more = late.length - 1;
    return build(hour, name, more
      ? { pre: "", fx: late[0].vendor, post: ` and ${more} more slipped past their dates. Let’s sort it.`, emoji: "😬", tone: "warn" }
      : { pre: "", fx: late[0].vendor, post: " slipped past its date. Let’s sort it.", emoji: "😬", tone: "warn" });
  }

  const today = open.filter((b) => b.nextDueDate === ctx.today);
  if (today.length === 1) return build(hour, name, { pre: "", fx: `${today[0].vendor} is due today`, post: ` — ${rs(today[0].expectedAmount)}.`, emoji: "🧾" });
  if (today.length > 1) {
    const total = today.reduce((n, b) => n + b.expectedAmount, 0);
    return build(hour, name, { pre: "", fx: `${today.length} bills are due today`, post: ` — ${rs(total)} in all.`, emoji: "🧾" });
  }

  const next = open.find((b) => b.nextDueDate > ctx.today);
  if (next && diff(next.nextDueDate, ctx.today) <= SOON) {
    const n = diff(next.nextDueDate, ctx.today);
    return build(hour, name, { pre: "Next up: ", fx: `${next.vendor} ${rel(next.nextDueDate, ctx.today)}`, post: `. ${n >= 4 ? "Plenty of time." : "Almost here."}`, emoji: "🧾" });
  }

  const p = parts(ctx.today);
  const paid = monthItems(bills, p.y, p.m, ctx).filter((i) => i.kind === "paid").length;
  if (paid > 0) return build(hour, name, { pre: "", fx: "Everything’s paid", post: " this month. Smug is allowed.", emoji: "✨", tone: "good" });

  return build(hour, name, { pre: "Nothing due ", fx: "for a while", post: ". Enjoy the quiet.", emoji: "🌿" });
}

/** While the bills load, or when they could not. */
export const billsWaiting = (hour: number, name: string | null | undefined, failed: boolean): Greeting =>
  failed
    ? build(hour, name, { pre: "We couldn’t load your ", fx: "bills", post: ".", emoji: "😕", tone: "warn" })
    : build(hour, name, { pre: "Getting your ", fx: "bills", post: " ready.", emoji: "⏳" });
