import type { ImportProgress, OnboardingPatch, OnboardingState } from "../../../../backend/src/services/onboarding";
import type { Bill, Budget } from "../../types/transaction";

// First-run setup, the parts that need no React. The server keeps only what cannot be derived (the step,
// what was dismissed); the checklist is worked out here from the data the app already loads.
// Types come from the backend service (type-only: nothing of it is bundled), the lists below are the runtime copies.

export type { ImportProgress, OnboardingPatch, OnboardingState };
export type Step = OnboardingState["step"];
export type HintPage = OnboardingState["hintsSeen"][number];

export const STEPS: readonly Step[] = ["welcome", "trust", "reading", "app"];
export const HINT_PAGES: readonly HintPage[] = ["dashboard", "transactions", "budgets", "bills", "subscriptions"];

/** The server's answer, or null when it is not a setup state (an error body, an older server). Null means "show no setup". */
export function readState(value: unknown): OnboardingState | null {
  if (value === null || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!STEPS.includes(v.step as Step) || typeof v.dismissed !== "boolean" || typeof v.tipsOff !== "boolean" || !Array.isArray(v.hintsSeen)) return null;
  return {
    step: v.step as Step,
    dismissed: v.dismissed,
    tipsOff: v.tipsOff,
    hintsSeen: v.hintsSeen.filter((h): h is HintPage => HINT_PAGES.includes(h as HintPage)),
    completedAt: typeof v.completedAt === "string" ? v.completedAt : null,
  };
}

/** The progress answer, or null when it is not one. */
export function readProgress(value: unknown): ImportProgress | null {
  if (value === null || typeof value !== "object") return null;
  const v = value as Partial<ImportProgress>;
  if (!v.gmail || typeof v.gmail.connected !== "boolean" || typeof v.emails !== "number") return null;
  return { ...(v as ImportProgress), recent: Array.isArray(v.recent) ? v.recent : [] };
}

/** True while setup still owns the first screens: not finished, and still on the welcome or the trust step. */
export function needsSetupScreen(state: OnboardingState | null | undefined): boolean {
  return !!state && !state.completedAt && (state.step === "welcome" || state.step === "trust");
}

/** Where the runner stands on the setup track (0 to 1). */
export function trackFor(view: "welcome" | "trust" | "other" | "declined"): number {
  return view === "welcome" ? 0 : 0.5;
}

/** How long to wait before asking again, or false to stop: keep going while Gmail is being read, stop once it is done, idle or failed,
 *  and pause while the tab is hidden (it asks again the moment the tab is back). */
export function pollDelay(progress: ImportProgress | null | undefined, hidden: boolean): number | false {
  if (hidden) return false;
  if (!progress) return 3000;
  return progress.gmail.reading || progress.gmail.running ? 3000 : false;
}

export type ChecklistId = "connect" | "review" | "plan" | "bills";
export type ChecklistItem = { id: ChecklistId; title: string; note: string; done: boolean; to: string; /** Nothing to do yet, so no button. */ off?: boolean };

export type ChecklistInput = {
  gmailConnected: boolean;
  /** Any purchase at all, from any source. */
  hasData: boolean;
  /** Gmail is being read right now. */
  reading: boolean;
  emailsRead: number;
  review: number;
  budgets: Pick<Budget, "periodType">[];
  bills: Pick<Bill, "source">[];
  hintsSeen: readonly string[];
  tipsOff: boolean;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The four setup steps, each worked out from existing data so it ticks itself off. */
export function buildChecklist(i: ChecklistInput): ChecklistItem[] {
  const connected = i.gmailConnected || i.hasData;
  const plans = i.budgets.some((b) => b.periodType === "monthly");
  // Bills come from the notices without a confirm button, so "checked" means: you added one yourself, or you opened Bills and took the tip.
  const billsChecked = i.bills.length > 0 && (i.bills.some((b) => b.source !== "email") || i.hintsSeen.includes("bills") || i.tipsOff);
  const reviewDone = connected && !i.reading && i.review === 0;
  return [
    {
      id: "connect",
      title: i.gmailConnected ? "Connect Gmail" : "Bring your purchases in",
      note: i.reading ? `Reading your emails. ${plural(i.emailsRead, "email")} so far.`
        : i.gmailConnected ? "Done. Your inbox is none the wiser."
          : connected ? "In. Gmail can still join later." : "Gmail, a statement, or typed by hand.",
      done: connected,
      to: "/setup?step=trust",
    },
    {
      id: "review",
      title: i.review > 0 ? `Review ${plural(i.review, "purchase")}` : "Review your purchases",
      note: i.review > 0 ? "We guessed the categories. You say yes." : reviewDone ? "All clear. Suspiciously tidy." : i.reading ? "We'll line them up as they arrive." : "Nothing to review yet.",
      done: reviewDone,
      to: "/transactions",
      off: i.review === 0 && !reviewDone,
    },
    {
      id: "plan",
      title: "Set a plan",
      note: plans ? "A limit is set. We'll email you at 80% and 100%." : "One limit is enough to start.",
      done: plans,
      to: "/budgets",
    },
    {
      id: "bills",
      title: "Check your bills",
      note: i.bills.length ? `${plural(i.bills.length, "bill")} found. Did we get them right?` : "Add the ones that never forget you.",
      done: billsChecked,
      to: "/bills",
    },
  ];
}

export const countDone = (items: ChecklistItem[]) => items.filter((x) => x.done).length;

/** The next step worth doing: not done, not waiting, and not put off for now. */
export function nextUp(items: ChecklistItem[], later: readonly ChecklistId[] = []): ChecklistItem | undefined {
  const open = items.filter((x) => !x.done && !x.off);
  return open.find((x) => !later.includes(x.id)) ?? open[0];
}

/** The one-liners on the strip. */
export const STRIP_LINE: Record<ChecklistId, (item: ChecklistItem) => string> = {
  connect: () => "Bring your purchases in",
  review: (item) => item.title,
  plan: () => "Set a plan",
  bills: () => "Check your bills",
};

/** One hint per page, first visit only. Plain and short; the dry remark goes next to the point, never in a warning. */
export const HINTS: Record<HintPage, { title: string; body: string }> = {
  dashboard: { title: "That one sentence is your month.", body: "It rewrites itself as you spend. Tap a number below to dig in." },
  transactions: { title: "We guessed. You decide.", body: "Open anything marked Needs review and say yes, or fix the category. Fix a merchant once and we remember it." },
  budgets: { title: "Pick a limit, any limit.", body: "We'll email you at 80% and 100%. Nothing is ever blocked, we're not your bank." },
  bills: { title: "These come back every month.", body: "Tap a bill to fix or remove it. We'll email you before each one is due." },
  subscriptions: { title: "Repeat charges land here.", body: "Each one shows when it renews next. Spot one that is not a subscription? Say so and it stops counting." },
};

/** The food limit chips, in rupees. */
export const FOOD_LIMITS = [20000, 25000, 35000] as const;
/** Same category the rest of the app uses for food (shared/categories.ts). */
export const FOOD_CATEGORY = "Food & Dining";
