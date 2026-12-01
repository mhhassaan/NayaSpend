import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DateField } from "./DateField";
import { addDays, addMonths, fullDate, longDate, monthWeeks, weekdayIndex } from "./dateMath";

// Monday 30 November 2026.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T12:00:00")); });
afterEach(() => vi.useRealTimers());

function Harness({ start = "2026-11-20", min, max, onPick }: { start?: string; min?: string; max?: string; onPick?: (d: string) => void }) {
  const [v, setV] = useState(start);
  return (
    <div onKeyDown={() => onPick?.("parent-heard-key")}>
      <DateField label="Next charge" value={v} min={min} max={max} name="date" onChange={(d) => { setV(d); onPick?.(d); }} />
      <button type="button">After</button>
      <output data-testid="value">{v}</output>
    </div>
  );
}
const field = () => screen.getByRole("button", { name: /^Next charge:/ });
const dialog = () => screen.getByRole("dialog", { name: /next charge/i });
const day = (name: RegExp | string) => within(dialog()).getByRole("button", { name });
const user = () => userEvent.setup();

describe("dateMath", () => {
  test("formats, adds and clamps like the app expects", () => {
    expect(longDate("2026-12-01")).toBe("Tue, 1 Dec 2026");
    expect(fullDate("2026-11-30")).toBe("Monday, 30 November 2026");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-15", -2)).toBe("2025-11-15");
    expect(weekdayIndex("2026-11-30")).toBe(0); // Monday first
    expect(weekdayIndex("2026-11-29")).toBe(6);
  });

  test("a month is whole weeks starting on Monday, padded with nulls", () => {
    const weeks = monthWeeks("2026-11-10");
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-11-01"]); // 1 Nov 2026 is a Sunday
    expect(weeks.flat().filter(Boolean)).toHaveLength(30);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });
});

describe("DateField", () => {
  test("the field shows the date the way the app writes it, and posts the raw value in a hidden input", () => {
    const { container } = render(<Harness />);
    expect(field()).toHaveTextContent("Fri, 20 Nov 2026");
    expect(field()).toHaveAccessibleName("Next charge: Friday, 20 November 2026");
    expect(container.querySelector('input[type="date"]')).toBeNull();
    expect(container.querySelector('input[type="hidden"][name="date"]')).toHaveValue("2026-11-20");
  });

  test("opens a dialog with the month, Monday first, today marked and the value selected", async () => {
    render(<Harness />);
    await user().click(field());
    expect(field()).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog()).getByRole("heading", { name: "November 2026" })).toBeInTheDocument();
    const heads = within(dialog()).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(day("Monday, 30 November 2026")).toHaveAttribute("aria-current", "date");
    expect(day("Friday, 20 November 2026").closest('[role="gridcell"]')).toHaveAttribute("aria-selected", "true");
    expect(day("Friday, 20 November 2026")).toHaveFocus();
  });

  test("clicking a day picks it, closes the calendar and gives focus back to the field", async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const u = user();
    await u.click(field());
    await u.click(day("Tuesday, 24 November 2026"));
    expect(onPick).toHaveBeenCalledWith("2026-11-24");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveFocus();
    expect(field()).toHaveTextContent("Tue, 24 Nov 2026");
  });

  test("the month arrows page through months and a day in the next month can be picked", async () => {
    render(<Harness />);
    const u = user();
    await u.click(field());
    await u.click(within(dialog()).getByRole("button", { name: "Next month" }));
    expect(within(dialog()).getByRole("heading", { name: "December 2026" })).toBeInTheDocument();
    await u.click(day("Sunday, 20 December 2026"));
    expect(screen.getByTestId("value")).toHaveTextContent("2026-12-20");
  });

  test("the Today button picks today", async () => {
    render(<Harness />);
    const u = user();
    await u.click(field());
    await u.click(within(dialog()).getByRole("button", { name: "Today" }));
    expect(screen.getByTestId("value")).toHaveTextContent("2026-11-30");
  });

  test("arrow keys move by a day or a week, Page keys by a month, Home and End to the ends of the week, Enter picks", async () => {
    render(<Harness />);
    const u = user();
    await u.click(field());
    await u.keyboard("{ArrowRight}");
    expect(day("Saturday, 21 November 2026")).toHaveFocus();
    await u.keyboard("{ArrowDown}");
    expect(day("Saturday, 28 November 2026")).toHaveFocus();
    await u.keyboard("{ArrowLeft}{ArrowUp}");
    expect(day("Friday, 20 November 2026")).toHaveFocus();
    await u.keyboard("{Home}");
    expect(day("Monday, 16 November 2026")).toHaveFocus();
    await u.keyboard("{End}");
    expect(day("Sunday, 22 November 2026")).toHaveFocus();
    await u.keyboard("{PageDown}");
    expect(within(dialog()).getByRole("heading", { name: "December 2026" })).toBeInTheDocument();
    expect(day("Tuesday, 22 December 2026")).toHaveFocus();
    await u.keyboard("{PageUp}{PageUp}");
    expect(within(dialog()).getByRole("heading", { name: "October 2026" })).toBeInTheDocument();
    await u.keyboard("{Enter}");
    expect(screen.getByTestId("value")).toHaveTextContent("2026-10-22");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Space picks too, and an arrow past the end of the month rolls into the next", async () => {
    render(<Harness start="2026-11-30" />);
    const u = user();
    await u.click(field());
    await u.keyboard("{ArrowRight}");
    expect(within(dialog()).getByRole("heading", { name: "December 2026" })).toBeInTheDocument();
    await u.keyboard(" ");
    expect(screen.getByTestId("value")).toHaveTextContent("2026-12-01");
  });

  test("days outside min and max are disabled, the arrows stop at them and the keyboard cannot leave the range", async () => {
    render(<Harness start="2026-11-20" min="2026-11-10" max="2026-11-25" />);
    const u = user();
    await u.click(field());
    expect(day("Monday, 9 November 2026")).toBeDisabled();
    expect(day("Tuesday, 10 November 2026")).toBeEnabled();
    expect(day("Wednesday, 25 November 2026")).toBeEnabled();
    expect(day("Thursday, 26 November 2026")).toBeDisabled();
    expect(within(dialog()).getByRole("button", { name: "Previous month" })).toBeDisabled();
    expect(within(dialog()).getByRole("button", { name: "Next month" })).toBeDisabled();
    await u.keyboard("{PageDown}");
    expect(day("Wednesday, 25 November 2026")).toHaveFocus();
    await u.keyboard("{PageUp}{PageUp}");
    expect(day("Tuesday, 10 November 2026")).toHaveFocus();
    await u.click(day("Thursday, 26 November 2026"));
    expect(screen.getByTestId("value")).toHaveTextContent("2026-11-20");
  });

  test("Today is off when today is outside the range", async () => {
    render(<Harness start="2026-11-20" max="2026-11-25" />);
    await user().click(field());
    expect(within(dialog()).getByRole("button", { name: "Today" })).toBeDisabled();
  });

  test("Escape closes, returns focus to the field and is not heard by a surrounding sheet", async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const u = user();
    await u.click(field());
    onPick.mockClear();
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveFocus();
    expect(screen.getByTestId("value")).toHaveTextContent("2026-11-20");
    expect(onPick).not.toHaveBeenCalledWith("parent-heard-key");
  });

  test("a press outside closes it without changing the value; a press inside does not", async () => {
    render(<Harness />);
    const u = user();
    await u.click(field());
    fireEvent.pointerDown(within(dialog()).getByRole("heading", { name: "November 2026" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("value")).toHaveTextContent("2026-11-20");
  });

  test("Tab stays inside the open calendar, both ways", async () => {
    render(<Harness />);
    const u = user();
    await u.click(field());
    const prev = within(dialog()).getByRole("button", { name: "Previous month" });
    const today = within(dialog()).getByRole("button", { name: "Today" });
    await u.tab({ shift: true }); // from the day, back to the next-month arrow
    await u.tab({ shift: true });
    expect(prev).toHaveFocus();
    await u.tab({ shift: true }); // wraps to the last control
    expect(today).toHaveFocus();
    await u.tab(); // and forward again to the first
    expect(prev).toHaveFocus();
    expect(screen.getByRole("button", { name: "After" })).not.toHaveFocus();
  });

  test("an empty value shows a prompt and opens on today", async () => {
    render(<DateField label="Next charge" value="" onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Next charge: no date chosen" })).toHaveTextContent("Choose a date");
    await user().click(screen.getByRole("button", { name: /^Next charge/ }));
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Monday, 30 November 2026" })).toHaveFocus();
  });
});
