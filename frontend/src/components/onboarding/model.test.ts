import { describe, expect, test } from "vitest";
import { buildChecklist, countDone, needsSetupScreen, nextUp, pollDelay, readProgress, readState, trackFor, type ChecklistInput, type ImportProgress } from "./model";

const input = (over: Partial<ChecklistInput> = {}): ChecklistInput => ({
  gmailConnected: false, hasData: false, reading: false, emailsRead: 0, review: 0, budgets: [], bills: [], hintsSeen: [], tipsOff: false, ...over,
});
const progress = (gmail: Partial<ImportProgress["gmail"]>): ImportProgress => ({
  gmail: { connected: true, reading: false, running: false, failed: false, errorType: null, ...gmail }, emails: 0, purchases: 0, bills: 0, subscriptions: 0, review: 0, recent: [],
});
const byId = (items: ReturnType<typeof buildChecklist>) => Object.fromEntries(items.map((i) => [i.id, i]));

describe("readState", () => {
  test("reads a real answer, and reads anything else as no setup", () => {
    expect(readState({ step: "trust", dismissed: false, hintsSeen: ["bills", "ghost"], tipsOff: false, completedAt: null })).toEqual({ step: "trust", dismissed: false, hintsSeen: ["bills"], tipsOff: false, completedAt: null });
    for (const bad of [{}, null, "x", { step: "nope", dismissed: false, tipsOff: false, hintsSeen: [] }, { step: "app" }]) expect(readState(bad)).toBeNull();
  });
  test("progress is read the same careful way", () => {
    expect(readProgress({})).toBeNull();
    expect(readProgress(progress({}))?.recent).toEqual([]);
  });
});

describe("needsSetupScreen", () => {
  const s = (step: "welcome" | "trust" | "reading" | "app", completedAt: string | null = null) => ({ step, dismissed: false, hintsSeen: [], tipsOff: false, completedAt });
  test("only a new person on the first two steps", () => {
    expect(needsSetupScreen(s("welcome"))).toBe(true);
    expect(needsSetupScreen(s("trust"))).toBe(true);
    expect(needsSetupScreen(s("reading"))).toBe(false);
    expect(needsSetupScreen(s("app"))).toBe(false);
    expect(needsSetupScreen(s("welcome", "2026-01-01T00:00:00.000Z"))).toBe(false);
    expect(needsSetupScreen(null)).toBe(false);
    expect(needsSetupScreen(undefined)).toBe(false);
  });
  test("the runner stands at the start on welcome and halfway on the rest", () => {
    expect([trackFor("welcome"), trackFor("trust"), trackFor("other"), trackFor("declined")]).toEqual([0, 0.5, 0.5, 0.5]);
  });
});

describe("pollDelay", () => {
  test("keeps asking every 3 seconds while Gmail is being read, or a run is in flight", () => {
    expect(pollDelay(undefined, false)).toBe(3000);
    expect(pollDelay(progress({ reading: true }), false)).toBe(3000);
    expect(pollDelay(progress({ reading: false, running: true }), false)).toBe(3000);
  });
  test("stops when it is done, idle or failed", () => {
    expect(pollDelay(progress({ reading: false, running: false }), false)).toBe(false);
    expect(pollDelay(progress({ reading: false, running: false, failed: true, errorType: "google_unavailable" }), false)).toBe(false);
  });
  test("pauses while the tab is hidden", () => {
    expect(pollDelay(progress({ reading: true }), true)).toBe(false);
    expect(pollDelay(undefined, true)).toBe(false);
  });
});

describe("buildChecklist", () => {
  test("a brand-new person: nothing is done and there is nothing to review yet", () => {
    const items = buildChecklist(input());
    expect(items.map((i) => i.id)).toEqual(["connect", "review", "plan", "bills"]);
    expect(countDone(items)).toBe(0);
    expect(byId(items).review.off).toBe(true);
    expect(byId(items).connect.to).toBe("/setup?step=trust");
  });

  test("connect is done by Gmail, or by any purchases at all (a statement, typed in)", () => {
    expect(byId(buildChecklist(input({ gmailConnected: true }))).connect).toMatchObject({ done: true, title: "Connect Gmail", note: "Done. Your inbox is none the wiser." });
    expect(byId(buildChecklist(input({ hasData: true }))).connect).toMatchObject({ done: true, title: "Bring your purchases in", note: "In. Gmail can still join later." });
  });

  test("while Gmail is read, connect shows the running count and review waits for the purchases", () => {
    const it = byId(buildChecklist(input({ gmailConnected: true, reading: true, emailsRead: 1 })));
    expect(it.connect.note).toBe("Reading your emails. 1 email so far.");
    expect(it.review).toMatchObject({ done: false, off: true });
    expect(byId(buildChecklist(input({ gmailConnected: true, reading: true, emailsRead: 41 }))).connect.note).toBe("Reading your emails. 41 emails so far.");
  });

  test("review counts what needs a look, and is done only when connected, read, and none are left", () => {
    expect(byId(buildChecklist(input({ gmailConnected: true, review: 12 }))).review).toMatchObject({ title: "Review 12 purchases", done: false, to: "/transactions" });
    expect(byId(buildChecklist(input({ gmailConnected: true, review: 1 }))).review.title).toBe("Review 1 purchase");
    expect(byId(buildChecklist(input({ gmailConnected: true, review: 0 }))).review).toMatchObject({ done: true, note: "All clear. Suspiciously tidy." });
  });

  test("a plan is done by any monthly budget", () => {
    expect(byId(buildChecklist(input({ budgets: [{ periodType: "monthly" }] }))).plan.done).toBe(true);
    expect(byId(buildChecklist(input({ budgets: [{ periodType: "weekly" }] }))).plan.done).toBe(false);
  });

  test("bills are checked by adding one yourself, or by taking the Bills tip; notices alone are not", () => {
    const notice = [{ source: "email" as const }];
    expect(byId(buildChecklist(input({ bills: notice }))).bills).toMatchObject({ done: false, note: "1 bill found. Did we get them right?" });
    expect(byId(buildChecklist(input({ bills: notice, hintsSeen: ["bills"] }))).bills.done).toBe(true);
    expect(byId(buildChecklist(input({ bills: notice, tipsOff: true }))).bills.done).toBe(true);
    expect(byId(buildChecklist(input({ bills: [{ source: "manual" }] }))).bills.done).toBe(true);
    expect(byId(buildChecklist(input({ bills: [] , hintsSeen: ["bills"] }))).bills).toMatchObject({ done: false, note: "Add the ones that never forget you." });
  });

  test("everything done is everything done", () => {
    const items = buildChecklist(input({ gmailConnected: true, hasData: true, budgets: [{ periodType: "monthly" }], bills: [{ source: "manual" }] }));
    expect(items.every((i) => i.done)).toBe(true);
    expect(countDone(items)).toBe(4);
  });
});

describe("nextUp", () => {
  const items = buildChecklist(input({ gmailConnected: true, hasData: true, review: 3 }));
  test("is the first open step", () => { expect(nextUp(items)?.id).toBe("review"); });
  test("moves on when a step is put off, and comes back to it when only that one is left", () => {
    expect(nextUp(items, ["review"])?.id).toBe("plan");
    expect(nextUp(items, ["review", "plan", "bills"])?.id).toBe("review");
  });
  test("waiting steps are never next, and nothing open means nothing next", () => {
    expect(nextUp(buildChecklist(input()), [])?.id).toBe("connect");
    expect(nextUp(buildChecklist(input({ gmailConnected: true, hasData: true, budgets: [{ periodType: "monthly" }], bills: [{ source: "manual" }] })))).toBeUndefined();
  });
});
