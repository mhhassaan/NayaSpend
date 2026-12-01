import type { Transaction } from "../../types/transaction";
import type { Greeting } from "../dashboard/greetingText";
import { live, plural, sentence } from "../transactions/model";
import { dshortOf } from "./dates";

// The header one-liners of Log a transaction and Upload a statement: the same greeting as the other pages (the hello comes from
// sentence(), by hour and first name), then one true sentence built from the transactions already loaded.

type Say = { pre: string; fx: string; post: string; emoji: string; tone?: Greeting["tone"] };
const build = (hour: number, name: string | null | undefined, say: Say): Greeting => ({ ...sentence(hour, name, say), ...(say.tone ? { tone: say.tone } : {}) });

/** "You've logged 3 things by hand this month." The count is the live rows typed by the person whose date is in this month. */
export function logGreeting(hour: number, name: string | null | undefined, rows: Transaction[] | undefined, today: string): Greeting {
  const manual = (rows ?? []).filter((t) => live(t) && t.source === "manual_missed");
  const month = manual.filter((t) => t.date.slice(0, 7) === today.slice(0, 7)).length;
  if (month > 0) return build(hour, name, { pre: "You’ve logged ", fx: plural(month, "thing", "things"), post: " by hand this month.", emoji: "✍️" });
  if (manual.length > 0) return build(hour, name, { pre: "", fx: "Nothing", post: " logged by hand yet this month. Log anything NayaPay didn’t email you.", emoji: "📝", tone: "muted" });
  return build(hour, name, { pre: "Log ", fx: "anything NayaPay didn’t email you", post: ".", emoji: "📝" });
}

/** "Statements have added 23 purchases, the latest from 28 Nov." Rows carry no upload time, so the latest purchase date stands in for it. */
export function uploadIdleLine(rows: Transaction[] | undefined): Omit<Say, "emoji"> {
  const fromStatements = (rows ?? []).filter((t) => live(t) && t.source === "statement_import");
  if (!fromStatements.length) return { pre: "Drop a NayaPay statement to fill in ", fx: "what the emails missed", post: "." };
  const latest = fromStatements.reduce((m, t) => (t.date.slice(0, 10) > m ? t.date.slice(0, 10) : m), "");
  return { pre: "Statements have added ", fx: plural(fromStatements.length, "purchase", "purchases"), post: `, the latest from ${dshortOf(latest)}.` };
}

export const uploadGreeting = (hour: number, name: string | null | undefined, say: Say) => build(hour, name, say);
