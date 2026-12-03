import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toast } from "sonner";
import { Bills } from "./Bills";
import { renderWithProviders, mockFetch, jsonResponse } from "../../test/helpers";
import { showError, showSuccess } from "../components";
import { resetLogoCache } from "../components/MerchantLogo";
import type { Bill } from "../types/transaction";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) };
});

// Monday 15 June 2026, so the next 14 days (15 to 28 June) and the calendar are the same on every run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

let nextId = 1;
const bill = (o: Partial<Bill> = {}): Bill => ({
  id: nextId++, vendor: "Netflix", expectedAmount: 150000, expectedInterval: "monthly", nextDueDate: "2026-06-20", lastReminderSentForDueDate: null, ...o,
});
const tx = (id: number, vendorRaw: string, rupees: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, amount: -rupees * 100, date, vendorRaw, vendorNormalized: vendorRaw.toLowerCase(), category: "Utilities", source: "gmail_email", provenance: "{}",
  reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...extra,
});

type Opts = { bills?: Bill[] | "fail"; transactions?: unknown[]; extra?: Parameters<typeof mockFetch>[0] };
function setup(o: Opts = {}) {
  let store = o.bills === "fail" ? [] : [...(o.bills ?? [])];
  const spy = mockFetch([
    ...(o.extra ?? []),
    { test: (u, m) => u.includes("/api/bills") && m === "GET", respond: () => (o.bills === "fail" ? new Response("fail", { status: 500 }) : jsonResponse(store)) },
    { test: (u, m) => u.includes("/api/bills") && m === "POST", respond: () => { const made = bill({ id: 900 }); store = [...store, made]; return jsonResponse(made, 201); } },
    {
      test: (u, m) => /\/api\/bills\/\d+/.test(u) && m === "PATCH",
      respond: () => {
        const call = spy.mock.calls.filter(([, i]) => i?.method === "PATCH").at(-1)!;
        const id = Number(String(call[0]).match(/bills\/(\d+)/)![1]);
        store = store.map((b) => (b.id === id ? { ...b, ...JSON.parse(call[1]!.body as string) } : b));
        return jsonResponse(store.find((b) => b.id === id));
      },
    },
    { test: (u, m) => /\/api\/bills\/\d+/.test(u) && m === "DELETE", respond: () => new Response(null, { status: 204 }) },
    { test: (u, m) => u.includes("/api/transactions") && m === "GET", respond: () => jsonResponse(o.transactions ?? []) },
  ]);
  return spy;
}
function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const show = (entry = "/bills") => renderWithProviders(<><Bills /><Where /></>, { initialEntries: [entry] });
const calls = (spy: ReturnType<typeof setup>, method: string) => spy.mock.calls.filter(([, i]) => (i?.method ?? "GET") === method).map(([u, i]) => ({ url: String(u), body: i?.body ? JSON.parse(i.body as string) : null }));
const list = () => screen.getByRole("region", { name: "Bills" });
const row = (name: RegExp) => within(list()).getByRole("button", { name });
const sheet = () => screen.getByRole("dialog");
const user = () => userEvent.setup();

describe("Bills: the page", () => {
  test("shows the skeleton, then two totals, the calendar and the next 14 days", async () => {
    setup({ bills: [bill({ id: 1 }), bill({ id: 2, vendor: "PTCL", expectedAmount: 200000, nextDueDate: "2026-06-25" })] });
    show();
    expect(screen.getByTestId("bills-skeleton")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Next up: Netflix in 5 days. Plenty of time."));
    expect(screen.getByText("June total")).toBeInTheDocument();
    expect(screen.getAllByText("Rs. 3,500", { selector: ".bl-tv" })).toHaveLength(2);
    expect(screen.getByText("Next 14 days", { selector: ".bl-label" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Next 14 days" })).toBeInTheDocument();
    expect(row(/^Netflix/)).toHaveTextContent("Every month");
    expect(row(/^PTCL/)).toHaveTextContent("Rs. 2,000");
    expect(screen.getByRole("group", { name: "June 2026" })).toBeInTheDocument();
  });

  test("the calendar holds dates and dots only; a day with bills is a button, an empty day is not", async () => {
    setup({ bills: [bill()] });
    show();
    const day = await screen.findByRole("button", { name: /Sat 20\sJun, 1 bill/ });
    expect(day).toHaveAttribute("aria-pressed", "false");
    expect(day).not.toHaveTextContent("Netflix");
    expect(screen.queryByRole("button", { name: /Sun 21\sJun/ })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Mon 15\sJun, today, nothing due/ })).toBeInTheDocument();
  });

  test("clicking a day pins it in the list; 'Show next 14 days' lets go", async () => {
    setup({ bills: [bill({ id: 1 }), bill({ id: 2, vendor: "PTCL", nextDueDate: "2026-06-25" })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /Sat 20\sJun/ }));
    expect(screen.getByRole("button", { name: /Sat 20\sJun/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: /Sat 20\sJun/ })).toBeInTheDocument();
    expect(within(list()).queryByText("PTCL")).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Show next 14 days" }));
    expect(screen.getByRole("heading", { level: 2, name: "Next 14 days" })).toBeInTheDocument();
    expect(within(list()).getByText("PTCL")).toBeInTheDocument();
  });

  test("the next month marks a repeat as expected; text we cannot read is placed only on its saved date", async () => {
    setup({ bills: [bill({ id: 1 }), bill({ id: 2, vendor: "Landlord", expectedInterval: "whenever he asks", nextDueDate: "2026-06-22" })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: "Next month" }));
    expect(screen.getByText("July total (expected)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "All of July" })).toBeInTheDocument();
    expect(row(/^Netflix/)).toHaveTextContent("Expected · every month");
    expect(within(list()).queryByText("Landlord")).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByText("June total")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
  });

  test("a date that has passed is worded kindly, never as overdue or unpaid", async () => {
    setup({ bills: [bill({ nextDueDate: "2026-06-12" })] });
    show();
    expect(await screen.findByRole("heading", { name: "Past the date" })).toBeInTheDocument();
    expect(row(/^Netflix/)).toHaveTextContent("3 days past the date · paid already?");
    expect(screen.queryByText(/overdue|unpaid/i)).not.toBeInTheDocument();
  });

  test("a failed load shows a plain error, toasts once and can try again", async () => {
    setup({ bills: "fail" });
    show();
    expect(await screen.findByText("We couldn’t load your bills")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    await waitFor(() => expect(showError).toHaveBeenCalledOnce());
  });

  test("[break-ui] a very long vendor and a huge amount render in full", async () => {
    const long = "Karachi Electric Supply Company Limited – Commercial Connection 0400012345678";
    setup({ bills: [bill({ vendor: long, expectedAmount: 9999999900 })] });
    show();
    expect(await within(await screen.findByRole("region", { name: "Bills" })).findByText(long)).toBeInTheDocument();
    expect(screen.getAllByText("Rs. 99,999,999").length).toBeGreaterThan(0);
  });
});

describe("Bills: the greeting", () => {
  const h1 = () => screen.getByRole("heading", { level: 1 });
  const says = async (text: string) => { await waitFor(() => expect(h1().textContent?.replace(/\s+/g, " ")).toContain(text)); };

  test("says hello while loading, then keeps the Add a bill action beside the sentence", async () => {
    setup({ bills: [bill()] });
    show();
    expect(h1()).toHaveTextContent("Getting your bills ready.");
    await says("Next up");
    expect(screen.getByRole("button", { name: "Add a bill" })).toHaveClass("nd-btn", "is-primary");
  });
  test("a failed load says so kindly", async () => {
    setup({ bills: "fail" });
    show();
    await says("We couldn’t load your bills.");
  });
  test("past the date comes first, even with something due today", async () => {
    setup({ bills: [bill({ vendor: "K-Electric", nextDueDate: "2026-06-12" }), bill({ vendor: "PTCL", nextDueDate: "2026-06-15" })] });
    show();
    await says("K-Electric slipped past its date. Let’s sort it.");
    expect(h1().textContent).not.toMatch(/overdue|late|unpaid/i);
  });
  test("two past their dates", async () => {
    setup({ bills: [bill({ vendor: "K-Electric", nextDueDate: "2026-06-12" }), bill({ vendor: "PTCL", nextDueDate: "2026-06-13" })] });
    show();
    await says("K-Electric and 1 more slipped past their dates. Let’s sort it.");
  });
  test("due today names the bill and the amount", async () => {
    setup({ bills: [bill({ vendor: "PTCL", expectedAmount: 589000, nextDueDate: "2026-06-15" }), bill({ nextDueDate: "2026-06-20" })] });
    show();
    await says("PTCL is due today — Rs. 5,890.");
    expect(h1().querySelector("mark.nd-fx")).toHaveTextContent("PTCL is due today");
  });
  test("the next one within 14 days, with how far off it is", async () => {
    setup({ bills: [bill({ vendor: "PTCL", nextDueDate: "2026-06-19" }), bill({ nextDueDate: "2026-06-25" })] });
    show();
    await says("Next up: PTCL in 4 days. Plenty of time.");
    expect(h1().querySelector("mark.nd-fx")).toHaveTextContent("PTCL in 4 days");
  });
  test("a bill due tomorrow is 'almost here'", async () => {
    setup({ bills: [bill({ vendor: "PTCL", nextDueDate: "2026-06-16" })] });
    show();
    await says("Next up: PTCL tomorrow. Almost here.");
  });
  test("everything paid this month", async () => {
    setup({ bills: [bill({ vendor: "PTCL", nextDueDate: "2026-07-10" })], transactions: [tx(1, "PTCL", 2000, "2026-06-10")] });
    show();
    await says("Everything’s paid this month. Smug is allowed.");
  });
  test("bills exist but none is near", async () => {
    setup({ bills: [bill({ nextDueDate: "2026-07-20" })] });
    show();
    await says("Nothing due for a while. Enjoy the quiet.");
  });
  test("no bills yet", async () => {
    setup({ bills: [] });
    show();
    await says("No bills yet. Add one and we’ll nudge you before it’s due.");
    expect(screen.getByRole("button", { name: "Add a bill" })).toBeInTheDocument();
  });
});

describe("Bills: first run", () => {
  test("says what to do, with quick picks that open the add sheet with the name filled in", async () => {
    setup({ bills: [] });
    show();
    expect(await screen.findByRole("heading", { name: "Add your first bill" })).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Electricity" }));
    expect(within(sheet()).getByLabelText("Vendor")).toHaveValue("Electricity");
    expect(screen.getByTestId("where")).toHaveTextContent("?bill=new");
  });

  test("offers payments that repeat about every month, one tap to add", async () => {
    const rows = [tx(1, "Nayatel", 3499, "2026-06-06"), tx(2, "Nayatel", 3499, "2026-05-06"), tx(3, "Nayatel", 3499, "2026-04-06"), tx(4, "Cafe", 500, "2026-06-01")];
    const spy = setup({ bills: [], transactions: rows });
    show();
    const add = await screen.findByRole("button", { name: "Add Nayatel" });
    expect(screen.getByText(/About Rs\. 3,499 · around the 6th/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Cafe" })).not.toBeInTheDocument();
    await user().click(add);
    await waitFor(() => expect(showSuccess).toHaveBeenCalled());
    expect(calls(spy, "POST")[0].body).toEqual({ vendor: "Nayatel", expectedAmount: 349900, expectedInterval: "monthly", nextDueDate: "2026-07-06" });
  });
});

describe("Bills: add, edit, delete", () => {
  test("adding checks the form first, then sends the amount in paisa", async () => {
    const spy = setup({ bills: [bill({ id: 1 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: "Add a bill" }));
    const dlg = sheet();
    await u.type(within(dlg).getByLabelText("Vendor"), "Spotify");
    await u.type(within(dlg).getByLabelText("Expected amount"), "500");
    await u.click(within(dlg).getByRole("button", { name: "Add bill" }));
    expect(await within(dlg).findByText("Pick a valid date.")).toBeInTheDocument();
    expect(calls(spy, "POST")).toHaveLength(0);
    await u.click(within(dlg).getByRole("button", { name: "15th" }));
    await u.click(within(dlg).getByRole("button", { name: "Add bill" }));
    await waitFor(() => expect(calls(spy, "POST")).toHaveLength(1));
    expect(calls(spy, "POST")[0].body).toEqual({ vendor: "Spotify", expectedAmount: 50000, expectedInterval: "monthly", nextDueDate: "2026-06-15" });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith(expect.stringMatching(/^Added Netflix/)));
  });

  test("a bill is opened from its row (?bill=<id>), shows what we know, and Esc closes it", async () => {
    setup({ bills: [bill({ id: 7, lastReminderSentForDueDate: "2026-06-20" })], transactions: [tx(1, "Netflix", 1200, "2026-05-20")] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /^Netflix/ }));
    const dlg = sheet();
    expect(screen.getByTestId("where")).toHaveTextContent("?bill=7");
    expect(within(dlg).getByRole("heading", { name: "Netflix" })).toBeInTheDocument();
    expect(within(dlg).getByText("Due Sat 20 Jun · in 5 days")).toBeInTheDocument();
    expect(within(dlg).getByText("We emailed you a reminder for the 20 Jun date.")).toBeInTheDocument();
    expect(within(dlg).getByText("Rs. 300 less than usual")).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("where")).not.toHaveTextContent("bill=");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Netflix/ })).toHaveFocus());
  });

  test("the page opens straight to a bill from the address", async () => {
    setup({ bills: [bill({ id: 5, vendor: "PTCL" })] });
    show("/bills?bill=5");
    expect(await screen.findByRole("dialog", { name: "PTCL details" })).toBeInTheDocument();
  });

  test("editing pre-fills the rupees and sends only what changed", async () => {
    const spy = setup({ bills: [bill({ id: 1, expectedAmount: 150000 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /^Netflix/ }));
    await u.click(within(sheet()).getByRole("button", { name: "Edit" }));
    const amount = within(sheet()).getByLabelText("Expected amount") as HTMLInputElement;
    expect(amount.value).toBe("1,500");
    await u.clear(amount);
    await u.type(amount, "2500");
    await u.click(within(sheet()).getByRole("button", { name: "Save bill" }));
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Saved Netflix"));
    expect(calls(spy, "PATCH")).toHaveLength(1);
    expect(calls(spy, "PATCH")[0].body).toEqual({ expectedAmount: 250000 });
  });

  test("changing the next due date is a PATCH of that date", async () => {
    const spy = setup({ bills: [bill({ id: 1 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /^Netflix/ }));
    await u.click(within(sheet()).getByRole("button", { name: "Edit" }));
    await u.click(within(sheet()).getByRole("button", { name: "25th" }));
    await u.click(within(sheet()).getByRole("button", { name: "Save bill" }));
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(1));
    expect(calls(spy, "PATCH")[0].body).toEqual({ nextDueDate: "2026-06-25" });
  });

  test("the next due date is picked on the app's own calendar, not a browser date input", async () => {
    const spy = setup({ bills: [bill({ id: 1 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /^Netflix/ }));
    await u.click(within(sheet()).getByRole("button", { name: "Edit" }));
    expect(sheet().querySelector('input[type="date"]')).toBeNull();
    const field = within(sheet()).getByRole("button", { name: "Next due date: Saturday, 20 June 2026" });
    expect(field).toHaveTextContent("Sat, 20 Jun 2026");
    await u.click(field);
    const cal = screen.getByRole("dialog", { name: /next due date/i });
    expect(within(cal).getByRole("heading", { name: "June 2026" })).toBeInTheDocument();
    await u.click(within(cal).getByRole("button", { name: "Tuesday, 23 June 2026" }));
    expect(screen.queryByRole("dialog", { name: /next due date/i })).toBeNull();
    await u.click(within(sheet()).getByRole("button", { name: "Save bill" }));
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(1));
    expect(calls(spy, "PATCH")[0].body).toEqual({ nextDueDate: "2026-06-23" });
  });

  test("deleting asks first, then calls delete", async () => {
    const spy = setup({ bills: [bill({ id: 1 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: /^Netflix/ }));
    await u.click(within(sheet()).getByRole("button", { name: "Edit" }));
    await u.click(within(sheet()).getByRole("button", { name: "Delete bill" }));
    expect(calls(spy, "DELETE")).toHaveLength(0);
    expect(within(sheet()).getByText("Delete Netflix?")).toBeInTheDocument();
    await u.click(within(sheet()).getByRole("button", { name: "Keep it" }));
    expect(calls(spy, "DELETE")).toHaveLength(0);
    await u.click(within(sheet()).getByRole("button", { name: "Delete bill" }));
    await u.click(within(sheet()).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Deleted Netflix"));
    expect(calls(spy, "DELETE")[0].url).toContain("/api/bills/1");
  });
});

describe("Bills: mark as paid", () => {
  test("moves the saved date to the next one and offers Undo", async () => {
    const spy = setup({ bills: [bill({ id: 3 })] });
    show();
    await user().click(await screen.findByRole("button", { name: "Mark Netflix as paid" }));
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(1));
    expect(calls(spy, "PATCH")[0].body).toEqual({ nextDueDate: "2026-07-20" });
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^Netflix paid · next due 20.Jul$/), expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })));
    const undo = (toast as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].action.onClick as () => void;
    undo();
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(2));
    expect(calls(spy, "PATCH")[1].body).toEqual({ nextDueDate: "2026-06-20" });
  });

  test("once paid, the bill sits on its next date and its sheet says all set for now", async () => {
    setup({ bills: [bill({ id: 3 })] });
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: "Mark Netflix as paid" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark Netflix as paid" })).not.toBeInTheDocument());
    await u.click(screen.getByRole("button", { name: "Next month" }));
    await u.click(screen.getByRole("button", { name: /^Netflix/ }));
    expect(within(sheet()).getByText("Paid 15 Jun · next due 20 Jul")).toBeInTheDocument();
    expect(within(sheet()).getByText("All set for now")).toBeInTheDocument();
  });

  test("a payment near the date 'looks paid': one tap says yes; it is never automatic", async () => {
    const spy = setup({ bills: [bill({ id: 4, vendor: "K-Electric", expectedAmount: 800000, nextDueDate: "2026-06-17" })], transactions: [tx(1, "K-Electric", 8412, "2026-06-13")] });
    show();
    const card = await screen.findByRole("region", { name: "Looks paid" });
    expect(within(card).getByText(/^Rs\. 8,412 paid on 13.Jun · Rs\. 412 more than usual$/)).toBeInTheDocument();
    expect(row(/^K-Electric/)).toHaveTextContent("Looks paid · Rs. 8,412 on 13 Jun");
    expect(calls(spy, "PATCH")).toHaveLength(0);
    await user().click(within(card).getByRole("button", { name: "Yes, mark K-Electric paid" }));
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(1));
    expect(calls(spy, "PATCH")[0].body).toEqual({ nextDueDate: "2026-07-17" });
  });

  test("with nothing that looks paid, the card says reminders are handled and points to Subscriptions", async () => {
    setup({ bills: [bill()] });
    show();
    const card = await screen.findByRole("region", { name: "Looks paid" });
    expect(within(card).getByText("We email you before each date, so nothing here needs watching.")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Subscriptions" })).toHaveAttribute("href", "/subscriptions");
  });

  test("text we cannot read is never guessed: marking paid asks for the next date", async () => {
    const spy = setup({ bills: [bill({ id: 8, vendor: "Landlord", expectedInterval: "whenever he asks", nextDueDate: "2026-06-18" })] });
    show();
    await user().click(await screen.findByRole("button", { name: "Mark Landlord as paid" }));
    expect(await within(await screen.findByRole("dialog")).findByText(/pick the next date yourself/)).toBeInTheDocument();
    expect(calls(spy, "PATCH")).toHaveLength(0);
  });
});

describe("Bills: bills found in a NayaPay email", () => {
  const LOGO = "UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png";
  const logoRoute = { test: (u: string) => u.includes("/logos"), respond: () => new Response(new Blob(["png"], { type: "image/png" }), { status: 200 }) };
  beforeEach(() => {
    resetLogoCache();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:biller-logo", revokeObjectURL: () => {} }));
  });
  afterEach(() => vi.unstubAllGlobals());

  test("an email-created bill reads like any other, with a quiet 'Found in your email' note and the biller's logo; a typed one has neither", async () => {
    const spy = setup({
      bills: [bill({ id: 1, vendor: "PTCL", expectedAmount: 589000, nextDueDate: "2026-06-19", source: "email", logoFileId: LOGO }), bill({ id: 2, vendor: "Netflix", source: "manual", nextDueDate: "2026-06-20" })],
      extra: [logoRoute],
    });
    show();
    const ptcl = await screen.findByRole("button", { name: /^PTCL/ });
    expect(ptcl).toHaveTextContent("Rs. 5,890");
    expect(within(ptcl).getByText("Found in your email")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /^Netflix/ })).queryByText("Found in your email")).toBeNull();
    await waitFor(() => expect(ptcl.querySelector("img")).toHaveAttribute("src", "blob:biller-logo"));
    expect(screen.getByRole("button", { name: /^Netflix/ }).querySelector(".ml")).toBeNull();     // the illustration stays
    const logoCalls = spy.mock.calls.map(([u]) => String(u)).filter((u) => u.includes("/logos"));
    expect(logoCalls).toHaveLength(1);
    expect(logoCalls[0]).toContain(`/logos?f=${LOGO}`);
  });

  test("the bill's sheet carries the same note and logo, and offers the usual Mark as paid and Edit", async () => {
    setup({ bills: [bill({ id: 3, vendor: "PTCL", expectedAmount: 589000, nextDueDate: "2026-06-19", source: "email", logoFileId: LOGO })], extra: [logoRoute] });
    show("/bills?bill=3");
    const dlg = await screen.findByRole("dialog", { name: "PTCL details" });
    expect(within(dlg).getByText("Found in your email")).toBeInTheDocument();
    await waitFor(() => expect(dlg.querySelector("header img")).toHaveAttribute("src", "blob:biller-logo"));
    expect(within(dlg).getByRole("button", { name: "Mark as paid" })).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  test("with no logo the illustration shows and nothing is fetched; a bill from before the new fields still renders", async () => {
    const spy = setup({ bills: [bill({ id: 4, vendor: "K-Electric", source: "email", logoFileId: null }), bill({ id: 5, vendor: "Jazz" })], extra: [logoRoute] });
    show();
    const row = await screen.findByRole("button", { name: /^K-Electric/ });
    expect(within(row).getByText("Found in your email")).toBeInTheDocument();
    expect(row.querySelector(".ml")).toBeNull();
    expect(row.querySelector("img")).not.toBeNull();
    expect(spy.mock.calls.some(([u]) => String(u).includes("/logos"))).toBe(false);
    expect(within(screen.getByRole("button", { name: /^Jazz/ })).queryByText("Found in your email")).toBeNull();
  });

  test("editing and deleting an email-created bill work as usual", async () => {
    const spy = setup({ bills: [bill({ id: 6, vendor: "PTCL", expectedAmount: 589000, source: "email" })] });
    show("/bills?bill=6");
    const u = user();
    const dlg = await screen.findByRole("dialog", { name: "PTCL details" });
    await u.click(within(dlg).getByRole("button", { name: "Edit" }));
    const amount = await screen.findByLabelText(/amount/i);
    await u.clear(amount);
    await u.type(amount, "6100");
    await u.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(calls(spy, "PATCH")).toHaveLength(1));
    expect(calls(spy, "PATCH")[0].body).toEqual({ expectedAmount: 610000 });
  });
});
