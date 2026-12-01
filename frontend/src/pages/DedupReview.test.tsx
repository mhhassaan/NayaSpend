import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DedupReview } from "./DedupReview";
import { renderWithProviders, mockFetch, jsonResponse } from "../../test/helpers";
import { showError } from "../components";
import type { Transaction } from "../types/transaction";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) };
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

let nextId = 1;
const tx = (o: Partial<Transaction>): Transaction => ({
  id: nextId++, amount: -125000, date: "2026-11-28", vendorRaw: "Foodpanda", vendorNormalized: "foodpanda", category: "Food", source: "gmail_email",
  provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...o,
});
/** One pending pair: the email side first, the statement side second. Amounts in rupees (negative = money out). */
const pair = (gid: string, rupees: number, eDate: string, eVendor: string, sDate: string, sVendor: string, category = "Food") => [
  tx({ dedupGroupId: gid, dedupResolution: "pending", amount: rupees * 100, date: eDate, vendorRaw: eVendor, vendorNormalized: eVendor.toLowerCase(), category, source: "gmail_email",
    provenance: JSON.stringify({ subject: "Payment successful", bodyExcerpt: `You paid Rs. ${Math.abs(rupees)} to ${eVendor}.` }) }),
  tx({ dedupGroupId: gid, dedupResolution: "pending", amount: rupees * 100, date: sDate, vendorRaw: sVendor, vendorNormalized: sVendor.toLowerCase(), category, source: "statement_import",
    provenance: JSON.stringify({ fileRef: "NayaPay-statement-Nov-2026.csv", rowIndex: 14 }) }),
];

// Ids come out in this order: g1 (1, 2), g2 (3, 4), g3 (5, 6), g4 (7, 8), g5 (9, 10), g6 (11, 12), plus a refund row.
function demo(): Transaction[] {
  nextId = 1;
  return [
    ...pair("g1", -1250, "2026-11-28", "Foodpanda", "2026-11-28", "FOODPANDA PAKISTAN KHI PK"),
    ...pair("g2", -8412, "2026-11-26", "K-Electric", "2026-11-27", "KELECTRIC BILL PAYMENT 0400123456", "Utilities"),
    ...pair("g3", -450, "2026-11-24", "Careem", "2026-11-24", "CAREEM RIDE KARACHI", "Transport"),
    ...pair("g4", -450, "2026-11-24", "Careem", "2026-11-24", "CAREEM RIDE KARACHI", "Transport"),
    ...pair("g5", -3899, "2026-11-22", "Daraz.pk", "2026-11-25", "DARAZ PK LAHORE", "Shopping"),
    ...pair("g6", 45000, "2026-11-18", "Hamza Traders", "2026-11-19", "IBFT FROM ****7730 HAMZA TRADERS", "Income"),
    tx({ amount: 389900, date: "2026-11-27", vendorRaw: "Daraz.pk", category: "Shopping" }),
  ];
}

type Opts = { rows?: Transaction[] | "fail" | "slow"; resolve?: (id: number, action: string) => Response };
function setup(o: Opts = {}) {
  let store = o.rows === "fail" || o.rows === "slow" ? [] : [...(o.rows ?? demo())];
  const spy = mockFetch([
    {
      test: (u, m) => /\/api\/transactions\/\d+\/resolve-dedup/.test(u) && m === "POST",
      respond: () => {
        const call = spy.mock.calls.filter(([, i]) => i?.method === "POST").at(-1)!;
        const id = Number(String(call[0]).match(/transactions\/(\d+)\//)![1]);
        const action = JSON.parse(call[1]!.body as string).action as string;
        if (o.resolve) return o.resolve(id, action);
        const group = store.find((t) => t.id === id)?.dedupGroupId;
        store = store
          .filter((t) => !(action === "kept" && t.dedupGroupId === group && t.id !== id))
          .map((t) => (t.dedupGroupId === group ? { ...t, dedupResolution: action as Transaction["dedupResolution"] } : t));
        return jsonResponse({ resolved: action });
      },
    },
    { test: (u, m) => u.includes("/api/transactions") && m === "GET", respond: () => (o.rows === "fail" ? new Response("fail", { status: 500 }) : o.rows === "slow" ? new Promise<Response>(() => {}) : jsonResponse(store)) },
  ]);
  return spy;
}
const posts = (spy: ReturnType<typeof setup>) => spy.mock.calls.filter(([, i]) => i?.method === "POST").map(([u, i]) => ({ id: Number(String(u).match(/transactions\/(\d+)\//)![1]), body: JSON.parse(i!.body as string), keepalive: !!i?.keepalive }));
const show = () => renderWithProviders(<DedupReview />);
const group = (name: RegExp) => screen.getByRole("region", { name });
const radio = (vendor: string, which: "email" | "statement" | "both") =>
  screen.getByRole("radio", { name: `${which === "email" ? "Keep the NayaPay email" : which === "statement" ? "Keep the statement line" : "Keep both entries"} for ${vendor}` });
const careemRadio = (n: number, which: "email" | "statement" | "both") => within(screen.getAllByRole("radiogroup", { name: "Decision for Careem" })[n]).getByRole("radio", { name: new RegExp(which === "email" ? "NayaPay email" : which === "statement" ? "statement line" : "both entries") });
const bar = () => screen.getByRole("complementary", { name: "Your plan" });
const spent = () => bar().querySelector(".dd-pb-s .dd-roll")!;
const got = () => bar().querySelector(".dd-pb-g .dd-roll");
const applyBtn = (n: number) => screen.getByRole("button", { name: `Apply ${n} ${n === 1 ? "decision" : "decisions"}` });
const toastMsg = () => String((toast as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]);
const toastUndo = () => ((toast as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1] as { action: { onClick: () => void } }).action.onClick();
const user = () => userEvent.setup();

/**
 * The Undo window is a 7 s setTimeout. RTL waits on timers it cannot advance when they are faked, so instead of faking the clock
 * this holds back exactly that timer: nothing is sent until the test lets the window end.
 */
function holdWindow() {
  const real = globalThis.setTimeout, realClear = globalThis.clearTimeout, held = new Map<number, () => void>();
  let n = 1e9;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === 7000) { held.set(++n, fn); return n; }
    return (real as (...a: unknown[]) => unknown)(fn, ms, ...rest);
  }) as never);
  vi.spyOn(globalThis, "clearTimeout").mockImplementation(((id: number) => { if (!held.delete(id)) realClear(id); }) as never);
  return { waiting: () => held.size, endWindow: async () => { await act(async () => { [...held.values()].forEach((f) => f()); held.clear(); }); } };
}

describe("DedupReview: the ledger", () => {
  test("shows the skeleton, then the pairs in three confidence groups", async () => {
    setup();
    show();
    expect(screen.getByTestId("dedup-skeleton")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("6 pairs to settle");
    const sure = group(/Almost certainly the same/), likely = group(/Probably the same/), look = group(/Worth a look/);
    expect(within(sure).getByRole("heading", { level: 2 })).toHaveTextContent("Almost certainly the same 1");
    expect(within(sure).getByText("Foodpanda")).toBeInTheDocument();
    expect(within(likely).getByRole("heading", { level: 2 })).toHaveTextContent("Probably the same 2");
    expect(within(likely).getByText("K-Electric")).toBeInTheDocument();
    expect(within(likely).getByText("Hamza Traders")).toBeInTheDocument();
    expect(within(look).getByRole("heading", { level: 2 })).toHaveTextContent("Worth a look 3");
    expect(within(look).getAllByText("Careem")).toHaveLength(2);
    expect(within(look).getByText("Daraz.pk")).toBeInTheDocument();
  });

  test("a pair that doesn't line up says why, in plain words", async () => {
    setup();
    show();
    const look = within(await screen.findByRole("region", { name: /Worth a look/ }));
    expect(look.getAllByText("A second payment of the same amount sits close by.")).toHaveLength(2);
    expect(look.getByText("A refund of the same amount arrived nearby.")).toBeInTheDocument();
  });

  test("sure and probable pairs are set to keep the email; 'Worth a look' is never pre-filled", async () => {
    setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    expect(radio("Foodpanda", "email")).toBeChecked();
    expect(radio("K-Electric", "email")).toBeChecked();
    expect(radio("Hamza Traders", "email")).toBeChecked();
    for (const r of within(group(/Worth a look/)).getAllByRole("radio")) expect(r).not.toBeChecked();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("3 need your call");
    expect(within(group(/Almost certainly/)).getByText("All 1 decided")).toBeInTheDocument();
    expect(within(group(/Worth a look/)).getByText("0 of 3 decided")).toBeInTheDocument();
  });

  test("each row has Email, Statement and Both; a click chooses, clicking again clears", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    await u.click(radio("Foodpanda", "statement"));
    expect(radio("Foodpanda", "statement")).toBeChecked();
    expect(radio("Foodpanda", "email")).not.toBeChecked();
    await u.click(radio("Foodpanda", "statement"));
    expect(radio("Foodpanda", "statement")).not.toBeChecked();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("4 need your call");
  });

  test("arrow keys move inside a segmented control and choose, like any radio group", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    radio("Foodpanda", "email").focus();
    await u.keyboard("{ArrowRight}");
    expect(radio("Foodpanda", "statement")).toBeChecked();
    expect(radio("Foodpanda", "statement")).toHaveFocus();
    await u.keyboard("{ArrowRight}{ArrowRight}");
    expect(radio("Foodpanda", "both")).toBeChecked();
    await u.keyboard("{ArrowLeft}");
    expect(radio("Foodpanda", "statement")).toBeChecked();
  });

  test("a row opens its two entries side by side in place, with the differences named", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    const open = screen.getByRole("button", { name: /^K-Electric.*compare the two entries/ });
    expect(open).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region", { name: "NayaPay email" })).not.toBeInTheDocument();
    await u.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    const email = screen.getByRole("region", { name: "NayaPay email" }), statement = screen.getByRole("region", { name: "Statement" });
    expect(within(email).getByText("Suggested to keep")).toBeInTheDocument();
    expect(within(email).getByText("Payment successful")).toBeInTheDocument();
    expect(within(email).getByText("You paid Rs. 8412 to K-Electric.")).toBeInTheDocument();
    expect(within(statement).getByText("KELECTRIC BILL PAYMENT ••••3456")).toBeInTheDocument();
    expect(within(statement).getByText("Row 14 of NayaPay-statement-Nov-2026.csv")).toBeInTheDocument();
    expect(within(email).getByText("Thu 26 Nov")).toBeInTheDocument();
    expect(within(statement).getByText("Fri 27 Nov")).toBeInTheDocument();
    expect(within(email).getAllByText("(differs)").length).toBeGreaterThan(0);
    expect(screen.getByText("1 day apart")).toBeInTheDocument();
    await u.click(open);
    expect(open).toHaveAttribute("aria-expanded", "false");
  });

  test("a 'Worth a look' pair suggests neither side", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    await u.click(screen.getByRole("button", { name: /^Daraz\.pk.*compare the two entries/ }));
    expect(screen.queryByText("Suggested to keep")).not.toBeInTheDocument();
    expect(screen.getByText(/A 3,899 refund from Daraz\.pk|A Rs\. 3,899 refund from Daraz\.pk/)).toBeInTheDocument();
  });

  test("there are no keyboard shortcuts and no key hints", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    await u.keyboard("e");
    await u.keyboard("{Shift>}{Enter}{/Shift}");
    expect(screen.queryByText(/shortcut/i)).not.toBeInTheDocument();
    expect(radio("Foodpanda", "email")).toBeChecked();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("3 need your call");
  });
});

describe("DedupReview: the plan bar", () => {
  test("shows what stops being counted twice, with spending and money in kept apart", async () => {
    setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    // Foodpanda 1,250 + K-Electric 8,412 stop counting in spending; Hamza Traders 45,000 is money in.
    expect(spent()).toHaveAccessibleName("9,662");
    expect(got()).toHaveAccessibleName("45,000");
    expect(within(bar()).queryByRole("img", { name: "54,662" })).not.toBeInTheDocument();
    expect(within(bar()).getByText("+ Rs.")).toBeInTheDocument();
    expect(within(bar()).getByText(/no longer double-counted/, { selector: ".dd-fl" })).toBeInTheDocument();
    expect(bar().querySelector(".dd-pb-m .dd-roll")).toHaveAccessibleName("3"); // decided
    expect(within(bar()).getByText("left", { exact: false })).toBeInTheDocument();
    expect(applyBtn(3)).toBeEnabled();
  });

  test("updates live as you decide, and 'Both' stops counting nothing", async () => {
    setup();
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    await u.click(careemRadio(0, "email")); // the newer Careem: 450 stops being counted
    expect(spent()).toHaveAccessibleName("10,112");
    expect(applyBtn(4)).toBeEnabled();
    await u.click(careemRadio(0, "both")); // two real purchases: nothing is hidden
    expect(spent()).toHaveAccessibleName("9,662");
    expect(applyBtn(4)).toBeEnabled();
    await u.click(radio("Hamza Traders", "both"));
    expect(got()).toHaveAccessibleName("0"); // money in: nothing hidden any more
    expect(spent()).toHaveAccessibleName("9,662");
  });

  test("Apply is disabled until something is decided; with only spending pairs there is no money-in figure", async () => {
    setup({ rows: pair("a", -500, "2026-11-20", "Careem", "2026-11-23", "CAREEM RIDE") });
    show();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("button", { name: /^Apply 0 decisions/ })).toBeDisabled();
    expect(within(bar()).queryByText("+ Rs.")).not.toBeInTheDocument();
    expect(spent()).toHaveAccessibleName("0");
  });
});

describe("DedupReview: saving", () => {
  test("Apply hides the pairs, says what happened with an Undo, and sends nothing until the window ends", async () => {
    const spy = setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    expect(toastMsg()).toBe("Resolved 3 pairs · Rs. 9,662 no longer counted twice · +Rs. 45,000 of money in");
    expect((toast as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1]).toMatchObject({ duration: 7000, action: { label: "Undo" } });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("3 pairs to settle");
    expect(screen.queryByText("Foodpanda")).toBeInTheDocument(); // listed under Settled, saving
    expect(screen.queryByRole("radiogroup", { name: "Decision for Foodpanda" })).not.toBeInTheDocument();
    expect(posts(spy)).toHaveLength(0);
    expect(win.waiting()).toBe(1);
    await win.endWindow();
    await waitFor(() => expect(posts(spy)).toHaveLength(3));
  });

  test("sends the right call for each choice: email, statement and both", async () => {
    const spy = setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(radio("Foodpanda", "statement")); // keep the statement line (id 2); K-Electric stays on its pre-filled email (id 3)
    await u.click(radio("Hamza Traders", "both")); // two purchases (confirmed_distinct on the email, id 11)
    await u.click(careemRadio(0, "email")); // the newer Careem pair (g4): email id 7
    await u.click(applyBtn(4));
    await win.endWindow();
    await waitFor(() => expect(posts(spy)).toHaveLength(4));
    const sent = posts(spy).map(({ id, body }) => `${id}:${body.action}`).sort();
    expect(sent).toEqual(["11:confirmed_distinct", "2:kept", "3:kept", "7:kept"].sort());
    expect(posts(spy).every((p) => !p.keepalive)).toBe(true);
  });

  test("Undo before the window ends sends nothing and brings the pairs back with their choices", async () => {
    const spy = setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(radio("Foodpanda", "both"));
    await u.click(applyBtn(3));
    expect(screen.queryByRole("radiogroup", { name: "Decision for Foodpanda" })).not.toBeInTheDocument();
    await act(async () => { toastUndo(); });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("6 pairs to settle");
    expect(radio("Foodpanda", "both")).toBeChecked();
    expect(toast).toHaveBeenLastCalledWith("Brought it back", expect.anything());
    expect(win.waiting()).toBe(0);
    expect(posts(spy)).toHaveLength(0);
  });

  test("Undo from the Settled row brings its batch back too", async () => {
    const spy = setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    await u.click(screen.getByRole("button", { name: /^Settled/ }));
    await u.click(screen.getByRole("button", { name: "Undo Foodpanda" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("6 pairs to settle");
    expect(win.waiting()).toBe(0);
    expect(posts(spy)).toHaveLength(0);
  });

  test("leaving the page inside the window sends the decisions at once, with keepalive", async () => {
    const spy = setup();
    const { unmount } = show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    expect(posts(spy)).toHaveLength(0);
    unmount();
    await waitFor(() => expect(posts(spy)).toHaveLength(3));
    expect(posts(spy).every((p) => p.keepalive)).toBe(true);
  });

  test("pagehide does the same without leaving the page", async () => {
    const spy = setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    await waitFor(() => expect(posts(spy)).toHaveLength(3));
    expect(posts(spy).every((p) => p.keepalive)).toBe(true);
  });

  test("a pair already settled on another device (409) is dropped quietly and the list refreshes", async () => {
    const spy = setup({ resolve: () => new Response("this dedup pair has already been resolved", { status: 409 }) });
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    await win.endWindow();
    await waitFor(() => expect(toast).toHaveBeenLastCalledWith("3 pairs were already settled on another device. Your list is up to date.", expect.anything()));
    expect(showError).not.toHaveBeenCalled();
    await waitFor(() => expect(spy.mock.calls.filter(([url, i]) => String(url).endsWith("/api/transactions") && (!i?.method || i.method === "GET"))).toHaveLength(2));
  });

  test("a save that fails puts the pair back and says so", async () => {
    setup({ resolve: (id) => (id === 1 ? new Response("boom", { status: 500 }) : jsonResponse({ resolved: "kept" })) });
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(applyBtn(3));
    await win.endWindow();
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringMatching(/^1 decision couldn't be saved, so it's back in your list\./)));
    expect(await screen.findByRole("radiogroup", { name: "Decision for Foodpanda" })).toBeInTheDocument();
    expect(radio("Foodpanda", "email")).toBeChecked();
  });

  test("settling one of two twins does not fill in a decision for the other", async () => {
    setup();
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(careemRadio(0, "email"));
    await u.click(applyBtn(4));
    await win.endWindow();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2 pairs to settle"));
    expect(within(group(/Worth a look/)).getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(0);
  });
});

describe("DedupReview: settled pairs", () => {
  const settled = () => [
    tx({ dedupGroupId: "s1", dedupResolution: "kept", amount: -62000, date: "2026-11-27", vendorRaw: "Careem", category: "Transport", source: "gmail_email" }),
    tx({ dedupGroupId: "s2", dedupResolution: "kept", amount: -349900, date: "2026-11-23", vendorRaw: "NAYATEL INTERNET", category: "Bills", source: "statement_import" }),
    tx({ dedupGroupId: "s3", dedupResolution: "confirmed_distinct", amount: -612000, date: "2026-11-21", vendorRaw: "Naheed Supermarket", category: "Groceries", source: "gmail_email" }),
    tx({ dedupGroupId: "s3", dedupResolution: "confirmed_distinct", amount: -612000, date: "2026-11-21", vendorRaw: "NAHEED SUPERMARKET", category: "Groceries", source: "statement_import" }),
    tx({ dedupGroupId: "s4", dedupResolution: "kept", amount: 4500000, date: "2026-11-15", vendorRaw: "Hamza Traders", category: "Income", source: "gmail_email" }),
  ];

  test("one collapsed 'Settled' group at the end, with a count and what it did to your totals", async () => {
    setup({ rows: [...demo(), ...settled()] });
    show();
    await screen.findByRole("heading", { level: 1 });
    const g = screen.getByRole("region", { name: /^Settled/ });
    expect(within(g).getByRole("heading", { level: 2 })).toHaveTextContent("Settled 4");
    const toggle = within(g).getByRole("button", { name: /^Settled/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Money out hidden: 620 + 3,499 (the hidden side matches the kept one); money in: 45,000. A both-kept pair hides nothing.
    expect(toggle).toHaveTextContent("Rs. 4,119 no longer counted twice · +Rs. 45,000 of money in");
    const regions = screen.getAllByRole("region");
    expect(regions.at(-1)).toBe(g);
  });

  test("opens to dimmed rows saying which entry was kept; no decision date and no Reopen", async () => {
    setup({ rows: [...demo(), ...settled()] });
    show();
    const u = user();
    await screen.findByRole("heading", { level: 1 });
    await u.click(screen.getByRole("button", { name: /^Settled/ }));
    const g = screen.getByRole("region", { name: /^Settled/ });
    const rows = within(g).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent("Careem");
    expect(rows[0]).toHaveTextContent("Purchase Fri 27 Nov · Kept the email, hid the statement line");
    expect(within(rows[0]).getByRole("img", { name: "Email kept, statement line hidden" })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("Purchase Mon 23 Nov · Kept the statement line, hid the email");
    expect(within(rows[1]).getByRole("img", { name: "Statement line kept, email hidden" })).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent("Kept both, they are two purchases");
    expect(within(rows[2]).getByRole("img", { name: "Email and statement line both kept" })).toBeInTheDocument();
    expect(rows[3]).toHaveTextContent("+Rs. 45,000");
    expect(within(g).queryByRole("button", { name: /reopen/i })).not.toBeInTheDocument();
    expect(within(g).queryByText(/Today|Yesterday|ago/)).not.toBeInTheDocument();
    expect(within(g).getByText(/only the one you kept is listed/)).toBeInTheDocument();
  });

  test("a pair you just applied shows under Settled as saving, then as a real row", async () => {
    setup({ rows: [...pair("a", -500, "2026-11-20", "Careem", "2026-11-20", "CAREEM RIDE"), ...pair("b", -900, "2026-11-19", "Naheed", "2026-11-19", "NAHEED SUPERMARKET")] });
    show();
    await screen.findByRole("heading", { level: 1 });
    const win = holdWindow();
    const u = user();
    await u.click(screen.getByRole("button", { name: /^Apply 2 decisions/ }));
    await u.click(screen.getByRole("button", { name: /^Settled/ }));
    expect(within(screen.getByRole("region", { name: /^Settled/ })).getAllByText(/· saving/)).toHaveLength(2);
    await win.endWindow();
    await waitFor(() => expect(screen.queryByText(/· saving/)).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1, name: /all clear/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "All settled" })).toBeInTheDocument();
    expect(screen.getByText(/You settled 2 pairs\. Rs\. 1,400 no longer counts twice in your spending\./)).toBeInTheDocument();
  });
});

describe("DedupReview: other states", () => {
  test("nothing waiting: an 'all clear' state, with the settled group still there", async () => {
    setup({ rows: [tx({ dedupGroupId: "s1", dedupResolution: "kept", amount: -62000, vendorRaw: "Careem", source: "gmail_email" })] });
    show();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("all clear");
    expect(screen.getByRole("heading", { level: 2, name: "Nothing to review" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Your plan" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^Settled/ })).toBeInTheDocument();
  });

  test("nothing at all: all clear and an empty settled group", async () => {
    setup({ rows: [] });
    show();
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing to review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Settled/ })).toHaveTextContent("Nothing settled yet");
  });

  test("a failed load says so and Try again loads the pairs", async () => {
    let fail = true;
    mockFetch([{ test: (u, m) => u.includes("/api/transactions") && m === "GET", respond: () => (fail ? new Response("fail", { status: 500 }) : jsonResponse(demo())) }]);
    show();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t load your pairs");
    expect(alert).toHaveTextContent("Nothing was changed.");
    await waitFor(() => expect(showError).toHaveBeenCalled());
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("6 pairs to settle");
  });

  test("a pair with a missing side is left out rather than half shown", async () => {
    const [email] = pair("a", -500, "2026-11-20", "Careem", "2026-11-20", "CAREEM RIDE");
    setup({ rows: [email] });
    show();
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing to review" })).toBeInTheDocument();
  });

  test("worst case: a very long name and a huge amount stay inside their row", async () => {
    const long = "Karachi Electric Supply Company Limited Commercial Connection 0400012345678";
    setup({ rows: pair("w", -1000000, "2026-11-10", long, "2026-11-10", long.toUpperCase(), "Utilities") });
    show();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("1 pair to settle");
    expect(screen.getByText(long)).toBeInTheDocument();
    expect(screen.getByText("−Rs. 1,000,000")).toBeInTheDocument();
    expect(spent()).toHaveAccessibleName("1,000,000");
  });
});
