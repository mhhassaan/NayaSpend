import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toast } from "sonner";
import { LogMissedTransaction } from "./LogMissedTransaction";
import { renderWithProviders, mockFetch, jsonResponse } from "../../test/helpers";
import { showError } from "../components";
import { amountText, cleanAmount, lookAlike, blankForm, parseAmount } from "../components/log/model";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(() => "t1"), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) };
});

// Monday 30 November 2026, so today, yesterday and "within 3 days" are the same on every run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  // Testing Library only drains its own waits when it sees a `jest` with advanceTimersByTime; vitest has no such global.
  vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  vi.setSystemTime(new Date("2026-11-30T12:00:00"));
  vi.clearAllMocks();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const tx = (id: number, vendorRaw: string, rupees: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, amount: -rupees * 100, date, vendorRaw, vendorNormalized: vendorRaw.toLowerCase(), category: "Food & Dining", source: "gmail_email", provenance: "{}",
  reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...extra,
});
const HISTORY = [
  tx(1, "Foodpanda", 1250, "2026-11-28"),
  tx(2, "Kolachi", 450, "2026-11-20", { source: "manual_missed", category: "Food & Dining" }),
  tx(3, "Kolachi", 600, "2026-11-10", { source: "manual_missed", category: "Food & Dining" }),
  tx(4, "Careem", 300, "2026-11-12", { category: "Transport" }),
  tx(5, "Paid to LESCO|Visa xxxx8978", 7000, "2026-11-05", { source: "statement_import", category: "Utilities" }),
];

function setup(history: unknown[] | "fail" = HISTORY, post: () => Response = () => jsonResponse({ id: 99, category: "Food & Dining" }, 201)) {
  return mockFetch([
    { test: (u, m) => u.includes("/api/missed-transactions") && m === "POST", respond: post },
    { test: (u, m) => u.includes("/api/transactions") && m === "GET", respond: () => (history === "fail" ? new Response("fail", { status: 500 }) : jsonResponse(history)) },
  ]);
}
const posts = (spy: ReturnType<typeof setup>) => spy.mock.calls.filter(([, i]) => i?.method === "POST");
const bodyOf = (spy: ReturnType<typeof setup>) => JSON.parse(posts(spy).at(-1)![1]!.body as string);
const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const amountBox = () => screen.getByLabelText("How much") as HTMLInputElement;
const whoBox = () => screen.getByLabelText("Who or where") as HTMLInputElement;
const logBtn = () => screen.getByRole("button", { name: /^Log (it$|\+?Rs\.)/ });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });
const windowEnds = () => act(async () => { await vi.advanceTimersByTimeAsync(7100); });
async function show(history: unknown[] | "fail" = HISTORY, post?: () => Response) {
  const spy = setup(history, post);
  const view = renderWithProviders(<LogMissedTransaction />);
  await settle();
  return { spy, view };
}
async function entry(u: ReturnType<typeof user>, amount: string, who: string) {
  await u.type(amountBox(), amount);
  await u.type(whoBox(), who);
}

describe("amount parsing", () => {
  test("understands commas, 1.5k, Rs and two decimals; refuses zero, junk and three decimals", () => {
    expect(parseAmount("1,250")).toBe(125000);
    expect(parseAmount("850.50")).toBe(85050);
    expect(parseAmount("1.5k")).toBe(150000);
    expect(parseAmount("2K")).toBe(200000);
    expect(parseAmount("Rs. 800")).toBe(80000);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("12abc")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(cleanAmount("1a,5-0k!")).toBe("1,50k");
    expect(amountText(150000)).toBe("1,500");
    expect(amountText(85050)).toBe("850.50");
  });
});

describe("Log a transaction: the form", () => {
  test("opens with the same greeting line as the other pages, a true count, and the upload link as the primary action where the other pages keep theirs", async () => {
    await show();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveClass("nd-greet");
    expect(h1).toHaveTextContent("Good afternoon. You’ve logged 2 things by hand this month.");
    expect(document.querySelector(".nd-head .nd-acts")).toContainElement(screen.getByRole("link", { name: "Upload a statement" }));
    expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveClass("nd-btn", "is-primary");
  });

  test("the greeting line is the first-time invitation when nothing was ever typed", async () => {
    await show([tx(1, "Foodpanda", 1250, "2026-11-28")]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Good afternoon. Log anything NayaPay didn’t email you.");
  });

  test("the greeting line says nothing yet this month when typed entries are all older, and counts one in the singular", async () => {
    const old = await show([tx(2, "Kolachi", 450, "2026-10-20", { source: "manual_missed" })]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing logged by hand yet this month.");
    old.view.unmount();
    await show([tx(3, "Kolachi", 450, "2026-11-02", { source: "manual_missed" }), tx(4, "Gone", 10, "2026-11-03", { source: "manual_missed", deletedAt: "2026-11-04" })]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You’ve logged 1 thing by hand this month.");
  });

  test("shows one heading, the amount first, a link to upload a statement, and none of the old stepper or false text", async () => {
    await show();
    expect(screen.getByRole("heading", { level: 1, name: /good afternoon/i })).toBeInTheDocument();
    const fields = screen.getAllByRole("textbox").map((el) => el.getAttribute("id"));
    expect(fields[0]).toBe(amountBox().id);
    expect(amountBox()).toHaveAttribute("inputmode", "decimal");
    expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveAttribute("href", "/statement-upload");
    expect(screen.queryByText(/ten days/i)).toBeNull();
    expect(screen.queryByText("Check transaction")).toBeNull();
    expect(screen.queryByRole("list", { name: "Entry progress" })).toBeNull();
  });

  test("the Money out / Money in switch moves its thumb, and the button says what will be logged", async () => {
    const u = user();
    await show();
    const group = screen.getByRole("group", { name: "Money out or in" });
    expect(group).toHaveAttribute("data-dir", "out");
    await u.click(screen.getByRole("button", { name: "Money in" }));
    expect(group).toHaveAttribute("data-dir", "in");
    expect(screen.getByRole("button", { name: "Money in" })).toHaveAttribute("aria-pressed", "true");
    await u.type(amountBox(), "9000");
    expect(logBtn()).toHaveTextContent("Log +Rs. 9,000 received");
  });

  test("validation never nags while typing: messages appear when a field is left or on Log, and clear once fixed", async () => {
    const u = user();
    await show();
    await u.type(amountBox(), "abc");
    expect(amountBox()).toHaveValue(""); // letters are not typed at all
    await u.type(amountBox(), "0");
    expect(screen.queryByText(/must be more than zero/)).toBeNull(); // still typing
    await u.click(document.body); // leaves the amount
    expect(screen.getByText("The amount must be more than zero.")).toBeInTheDocument();
    await u.clear(amountBox());
    await u.type(amountBox(), "5");
    expect(screen.queryByText("The amount must be more than zero.")).toBeNull(); // fixed: gone at once
    await u.click(whoBox());
    expect(screen.queryByText(/Say who it was for/)).toBeNull(); // focusing is not leaving
    await u.click(logBtn()); // Log with no name
    expect(screen.getByText(/Say who it was for/)).toBeInTheDocument();
    expect(whoBox()).toHaveFocus();
  });

  test("an empty Log reports the amount first and focuses it; nothing is sent", async () => {
    const u = user();
    const { spy } = await show();
    await u.click(logBtn());
    expect(screen.getByText("Enter how much it was.")).toBeInTheDocument();
    expect(amountBox()).toHaveFocus();
    await windowEnds();
    expect(posts(spy)).toHaveLength(0);
  });
});

describe("Log a transaction: autocomplete and category", () => {
  test("suggests names from your own history, and picking one fills the name and moves to the amount", async () => {
    const u = user();
    await show();
    await u.type(whoBox(), "ko");
    const list = screen.getByRole("listbox");
    expect(within(list).getByRole("option", { name: /Kolachi/ })).toBeInTheDocument();
    expect(within(list).getByText(/you logged this/)).toBeInTheDocument();
    expect(within(list).queryByText(/LESCO/)).toBeNull(); // statement lines are not suggested
    await u.click(within(list).getByRole("option", { name: /Kolachi/ }));
    expect(whoBox()).toHaveValue("Kolachi");
    expect(amountBox()).toHaveFocus();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("the keyboard can pick a suggestion: arrows then Enter", async () => {
    const u = user();
    await show();
    await u.type(whoBox(), "car");
    await u.keyboard("{ArrowDown}{Enter}");
    expect(whoBox()).toHaveValue("Careem");
    expect(logBtn()).toBeInTheDocument(); // Enter chose the name; it did not log
  });

  test("guesses the category from the name's past category, and the guess is what is sent", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "300", "Careem");
    expect(screen.getByText("Transport")).toBeInTheDocument();
    expect(screen.getByText(/You filed Careem under Transport before/)).toBeInTheDocument();
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy).category).toBe("Transport");
  });

  test("a name with no history has no guess and sends no category; the person can still choose one", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "500", "Tea stall");
    expect(screen.getByText("No category yet")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Change" }));
    await u.click(screen.getByRole("button", { name: "Groceries" }));
    expect(screen.getByText("You chose this")).toBeInTheDocument();
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy).category).toBe("Groceries");

    await entry(u, "20", "Mystery"); // no choice, no guess
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy)).not.toHaveProperty("category");
  });
});

describe("Log a transaction: category chips and the calendar", () => {
  test("every category chip is a dot in its own colour plus the name, and the chosen one is pressed", async () => {
    const u = user();
    await show();
    await entry(u, "500", "Tea stall");
    await u.click(screen.getByRole("button", { name: "Change" }));
    const group = screen.getByRole("group", { name: "Category" });
    const chips = within(group).getAllByRole("button");
    expect(chips.length).toBeGreaterThanOrEqual(7);
    for (const chip of chips) {
      expect(chip).toHaveClass("tx-chip");
      expect(chip.style.getPropertyValue("--cc")).toMatch(/^var\(--nd-c\d\)$/);
      expect(chip.querySelector("i")).not.toBeNull();
      expect(chip.querySelector("img")).toBeNull();
      expect(chip).toHaveAttribute("aria-pressed", "false");
    }
    expect(within(group).getByRole("button", { name: "Transfers" }).style.getPropertyValue("--cc")).toBe("var(--nd-c2)");
    expect(within(group).getByRole("button", { name: "Groceries" }).style.getPropertyValue("--cc")).toBe("var(--nd-c6)");
    await u.click(within(group).getByRole("button", { name: "Groceries" }));
    expect(within(group).getByRole("button", { name: "Groceries" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getAllByRole("button").filter((el) => el.getAttribute("aria-pressed") === "true")).toHaveLength(1);
  });

  test("the category pill and the No category yet pill are a dot and the name", async () => {
    const u = user();
    await show();
    await entry(u, "300", "Careem");
    const pill = screen.getByText("Transport").closest(".lt-pill") as HTMLElement;
    expect(pill.style.getPropertyValue("--cc")).toBe("var(--nd-c4)");
    expect(pill.querySelector("i")).not.toBeNull();
    expect(pill.querySelector("img")).toBeNull();
    await u.clear(amountBox());
    await u.clear(whoBox());
    await entry(u, "20", "Mystery");
    const none = screen.getByText("No category yet").closest(".lt-pill") as HTMLElement;
    expect(none.querySelector("i")).not.toBeNull();
    expect(none.querySelector("img")).toBeNull();
    expect(none.style.getPropertyValue("--cc")).toBe("");
  });

  test("another date comes from the app's calendar, never after today, and Today and Yesterday still work beside it", async () => {
    const u = user();
    const { spy } = await show();
    expect(document.querySelector('input[type="date"]')).toBeNull();
    const other = screen.getByRole("button", { name: "Other date" });
    await u.click(other);
    const cal = screen.getByRole("dialog", { name: /date, choose a date/i });
    // Today is Monday 30 November: the last enabled day, and there is no way forward to a later month.
    expect(within(cal).getByRole("button", { name: "Monday, 30 November 2026" })).toBeEnabled();
    expect(within(cal).getByRole("button", { name: "Next month" })).toBeDisabled();
    await u.click(within(cal).getByRole("button", { name: "Monday, 23 November 2026" }));
    expect(screen.getByRole("button", { name: "Mon, 23 Nov 2026" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Today" })).toHaveAttribute("aria-checked", "false");
    await entry(u, "250", "Tea stall");
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy).date).toBe("2026-11-23");
    await u.click(screen.getByRole("radio", { name: "Yesterday" }));
    expect(screen.getByRole("button", { name: "Other date" })).toBeInTheDocument();
  });
});

describe("Log a transaction: the deferred save", () => {
  test("posts a positive amount, the direction, the date and the category, but only when the 7 second window ends", async () => {
    const u = user();
    const { spy } = await show();
    await u.click(screen.getByRole("button", { name: "Money in" }));
    await entry(u, "1.5k", "Kolachi");
    await u.click(logBtn());
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Rs. 1,500"), expect.objectContaining({ duration: 7000, action: expect.objectContaining({ label: "Undo" }) }));
    expect(screen.getByText(/Saving…/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(6900); });
    expect(posts(spy)).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(posts(spy)).toHaveLength(1);
    expect(bodyOf(spy)).toEqual({ vendorRaw: "Kolachi", amountCents: 150000, date: "2026-11-30", direction: "in", category: "Food & Dining" });
    expect(await screen.findByText(/· Saved/)).toBeInTheDocument();
  });

  test("Money out is sent as direction out with a positive amount", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "1,250", "Corner shop");
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy)).toMatchObject({ amountCents: 125000, direction: "out" });
    expect(bodyOf(spy).amountCents).toBeGreaterThan(0);
  });

  test("Undo inside the window sends nothing, and puts the entry back in the form", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "800", "Tea stall");
    await u.click(logBtn());
    const undo = (toast as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].action.onClick as () => void;
    act(() => undo());
    expect(amountBox()).toHaveValue("800");
    expect(whoBox()).toHaveValue("Tea stall");
    expect(screen.getByText("Nothing logged yet. What you log appears here.")).toBeInTheDocument();
    await windowEnds();
    expect(posts(spy)).toHaveLength(0);
  });

  test("Undo from the list removes it without sending anything", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "800", "Tea stall");
    await u.click(logBtn());
    await u.click(screen.getByRole("button", { name: "Undo Tea stall" }));
    expect(screen.queryByText(/Saving…/)).toBeNull();
    await windowEnds();
    expect(posts(spy)).toHaveLength(0);
  });

  test("leaving the page inside the window sends it at once, with keepalive", async () => {
    const u = user();
    const { spy, view } = await show();
    await entry(u, "800", "Tea stall");
    await u.click(logBtn());
    expect(posts(spy)).toHaveLength(0);
    view.unmount();
    expect(posts(spy)).toHaveLength(1);
    expect(posts(spy)[0][1]).toMatchObject({ keepalive: true });
    expect(bodyOf(spy)).toMatchObject({ vendorRaw: "Tea stall", amountCents: 80000 });
    await windowEnds();
    expect(posts(spy)).toHaveLength(1); // the timer did not send it a second time
  });

  test("closing the tab (pagehide) inside the window also sends it", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "800", "Tea stall");
    await u.click(logBtn());
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(posts(spy)).toHaveLength(1);
    expect(posts(spy)[0][1]).toMatchObject({ keepalive: true });
  });

  test("a failed save shows the reason and a Try again that sends it once more", async () => {
    const u = user();
    let fail = true;
    const { spy } = await show(HISTORY, () => (fail ? new Response("amountCents must be a whole number", { status: 400 }) : jsonResponse({ id: 5, category: "Food & Dining" }, 201)));
    await entry(u, "800", "Tea stall");
    await u.click(logBtn());
    await windowEnds();
    expect(showError).toHaveBeenCalled();
    expect(screen.getByText(/Could not save/)).toBeInTheDocument();
    fail = false;
    await u.click(screen.getByRole("button", { name: "Try Tea stall again" }));
    await settle();
    expect(posts(spy)).toHaveLength(2);
    expect(screen.getByText(/· Saved/)).toBeInTheDocument();
  });

  test("log another: the form clears, the amount is focused again, the date and direction stay", async () => {
    const u = user();
    await show();
    await u.click(screen.getByRole("button", { name: "Money in" }));
    await u.click(screen.getByRole("radio", { name: "Yesterday" }));
    await entry(u, "250", "Tea stall");
    await u.click(logBtn());
    expect(amountBox()).toHaveValue("");
    expect(whoBox()).toHaveValue("");
    expect(amountBox()).toHaveFocus();
    expect(screen.queryByText(/Enter how much/)).toBeNull(); // the cleared form does not scold
    expect(screen.getByRole("button", { name: "Money in" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("radio", { name: "Yesterday" })).toHaveAttribute("aria-checked", "true");
    expect(within(screen.getByRole("region", { name: "Logged in this visit" })).getByText("Tea stall")).toBeInTheDocument();
  });

  test("Enter in the amount moves to the name; Enter in the name logs", async () => {
    const u = user();
    const { spy } = await show();
    await u.type(amountBox(), "75{Enter}");
    expect(whoBox()).toHaveFocus();
    await u.type(whoBox(), "Tea stall{Enter}");
    await windowEnds();
    expect(bodyOf(spy)).toMatchObject({ vendorRaw: "Tea stall", amountCents: 7500 });
  });
});

describe("Log a transaction: the look-alike check", () => {
  test("asks before logging what an email already captured: same amount within 3 days, same direction, similar name", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "1250", "Foodpanda");
    await u.tab(); // leaves the name
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Looks like this was already captured from a NayaPay email on 28 Nov: Foodpanda, Rs. 1,250. Log anyway?");
    await u.click(logBtn());
    expect(posts(spy)).toHaveLength(0);
    await windowEnds();
    expect(posts(spy)).toHaveLength(0); // nothing is sent until the person decides
    await u.click(within(note).getByRole("button", { name: "Log anyway" }));
    await windowEnds();
    expect(posts(spy)).toHaveLength(1);
    expect(bodyOf(spy)).toMatchObject({ vendorRaw: "Foodpanda", amountCents: 125000 });
  });

  test("Don't log it clears the form and sends nothing", async () => {
    const u = user();
    const { spy } = await show();
    await entry(u, "1250", "Foodpanda");
    await u.tab();
    await u.click(screen.getByRole("button", { name: "Don't log it" }));
    expect(amountBox()).toHaveValue("");
    expect(screen.queryByRole("status")).toBeNull();
    await windowEnds();
    expect(posts(spy)).toHaveLength(0);
  });

  test("stays quiet while the name is still being typed, for another amount, another direction, or a date more than 3 days away", async () => {
    const u = user();
    await show();
    await u.type(amountBox(), "1250");
    await u.type(whoBox(), "Foodpa");
    expect(screen.queryByRole("status")).toBeNull(); // not while typing
    await u.tab();
    expect(screen.getByRole("status")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Money in" }));
    expect(screen.queryByRole("status")).toBeNull(); // money in is a different thing
    await u.click(screen.getByRole("button", { name: "Money out" }));
    expect(screen.getByRole("status")).toBeInTheDocument();
    await u.clear(amountBox());
    await u.type(amountBox(), "1251");
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("the pure check: 3 days is in, 4 days is out, a different name is out, statement rows count", () => {
    const f = { ...blankForm("2026-12-01"), amount: "1250", vendor: "Foodpanda", date: "2026-12-01" };
    const rows = HISTORY as never;
    expect(lookAlike(f, rows, [])?.kind).toBe("gmail_email"); // 28 Nov to 1 Dec is 3 days
    expect(lookAlike({ ...f, date: "2026-12-02" }, rows, [])).toBeNull();
    expect(lookAlike({ ...f, vendor: "Zxqv" }, rows, [])).toBeNull();
    expect(lookAlike({ ...f, amount: "7000", vendor: "lesco", date: "2026-11-06" }, rows, [])?.kind).toBe("statement_import");
    expect(lookAlike({ ...f, okDup: `125000|2026-12-01|out|foodpanda` }, rows, [])).toBeNull();
  });

  test("logging the same entry twice in a row asks first", async () => {
    const u = user();
    await show();
    await entry(u, "80", "Tea stall");
    await u.click(logBtn());
    await entry(u, "80", "Tea stall");
    await u.tab();
    expect(screen.getByRole("status")).toHaveTextContent("You logged Rs. 80 for Tea stall a moment ago");
  });
});

describe("Log a transaction: your history", () => {
  test("lists your usual places for one-tap logging, and 'Same as last time' fills the amount", async () => {
    const u = user();
    await show();
    const usual = screen.getByRole("region", { name: "Your usual places" });
    expect(within(usual).getByText(/Rs. 450 last time/)).toBeInTheDocument();
    await u.click(within(usual).getByRole("button", { name: /Kolachi/ }));
    expect(whoBox()).toHaveValue("Kolachi");
    expect(amountBox()).toHaveFocus();
    await u.click(screen.getByRole("button", { name: /Same as last time, Rs. 450/ }));
    expect(amountBox()).toHaveValue("450");
    expect(whoBox()).toHaveFocus();
  });

  test("still works, and says so, when the history does not load", async () => {
    const u = user();
    const { spy } = await show("fail");
    expect(screen.getByText(/history did not load/)).toBeInTheDocument();
    await entry(u, "300", "Careem");
    await u.click(logBtn());
    await windowEnds();
    expect(bodyOf(spy)).toEqual({ vendorRaw: "Careem", amountCents: 30000, date: "2026-11-30", direction: "out" });
  });
});
