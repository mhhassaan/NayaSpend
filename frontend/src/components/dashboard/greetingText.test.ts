import { describe, expect, test } from "vitest";
import { firstName, greetingFor, helloFor } from "./greetingText";

const base = { hour: 19, displayName: "Hassaan Ahmed", month: "2026-11", isCurrent: true, today: "2026-11-26", spentCents: 7143146, budget: 7600000, budgetSpent: 7143146 };
const sentence = (g: ReturnType<typeof greetingFor>) => `${g.hello} ${g.pre}${g.fx}${g.post}`;

describe("greeting", () => {
  test("the current month's left is after bills still due, like the stat section", () => {
    const bills = [{ id: 1, vendor: "K-Electric", expectedAmount: 1050000, expectedInterval: "monthly", nextDueDate: "2026-11-28", lastReminderSentForDueDate: null }];
    expect(greetingFor({ ...base, budgetSpent: 4000000, today: "2026-11-20", bills }).fx).toBe("Rs. 25,500 left");
    expect(greetingFor({ ...base, budgetSpent: 4000000, today: "2026-11-20", comingCents: 3000000 }).fx).toBe("Rs. 6,000 left");
    expect(greetingFor({ ...base, budgetSpent: 4000000, today: "2026-11-20", comingCents: 4000000 }).fx).toBe("Rs. 4,000 over");
  });
  test("hello follows the hour and uses the first name", () => {
    expect(helloFor(2)).toEqual({ lead: "Still up", question: true });
    expect(helloFor(9).lead).toBe("Good morning");
    expect(helloFor(14).lead).toBe("Good afternoon");
    expect(helloFor(19).lead).toBe("Good evening");
    expect(helloFor(23).lead).toBe("Good night");
    expect(firstName("  Hassaan Ahmed ")).toBe("Hassaan");
    expect(firstName("")).toBeNull();
    expect(greetingFor({ ...base, hour: 2 }).hello).toBe("Still up, Hassaan?");
    expect(greetingFor({ ...base, displayName: null }).hello).toBe("Good evening.");
  });
  test("close to the limit counts the days left, today included", () => {
    const g = greetingFor(base);
    expect(sentence(g)).toBe("Good evening, Hassaan. You have Rs. 4,569 left for the last 5 days.");
    expect([g.tone, g.emoji]).toEqual(["accent", "⏳"]);
    expect(greetingFor({ ...base, today: "2026-11-30" }).post).toBe(" for today.");
  });
  test("on track, over, no plan", () => {
    expect(sentence(greetingFor({ ...base, budgetSpent: 4000000 }))).toBe("Good evening, Hassaan. You have Rs. 36,000 left, and you’re on track.");
    const over = greetingFor({ ...base, budgetSpent: 7810000 });
    expect(sentence(over)).toBe("Good evening, Hassaan. You’re Rs. 2,100 over your plan this month.");
    expect(over.emoji).toBe("🫣");
    const none = greetingFor({ ...base, budget: null });
    expect(sentence(none)).toBe("Good evening, Hassaan. You’ve spent Rs. 71,431 so far this month.");
    expect([none.tone, none.emoji]).toEqual(["muted", "👀"]);
  });
  test("a bill due within two days takes over, unless the plan is already over", () => {
    const bills = [{ id: 1, vendor: "K-Electric", expectedAmount: 1050000, expectedInterval: "monthly", nextDueDate: "2026-11-28", lastReminderSentForDueDate: null }];
    const g = greetingFor({ ...base, budgetSpent: 4000000, bills });
    expect(sentence(g)).toBe("Good evening, Hassaan. Your K-Electric bill of Rs. 10,500 is due in 2 days.");
    expect(g.emoji).toBe("🧾");
    expect(greetingFor({ ...base, budgetSpent: 4000000, today: "2026-11-28", bills }).post).toBe(" is due today.");
    expect(greetingFor({ ...base, budgetSpent: 4000000, today: "2026-11-25", bills }).emoji).toBe("🌿");
    expect(greetingFor({ ...base, budgetSpent: 7810000, bills }).emoji).toBe("🫣");
  });
  test("past months say how the month ended against the plan", () => {
    const under = greetingFor({ ...base, month: "2026-10", isCurrent: false, budgetSpent: 6321000 });
    expect(`${under.pre}${under.fx}${under.post}`).toBe("October ended Rs. 12,790 under your plan.");
    expect(under.emoji).toBe("🎉");
    const over = greetingFor({ ...base, month: "2026-09", isCurrent: false, budgetSpent: 7800000 });
    expect(`${over.pre}${over.fx}${over.post}`).toBe("September ended Rs. 2,000 over your plan.");
    expect(over.emoji).toBe("📉");
    expect(greetingFor({ ...base, month: "2026-09", isCurrent: false, budget: null }).post).toBe(" in September.");
  });
});
