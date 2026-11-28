import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { Bills } from "./Bills";
import { renderWithProviders, mockFetch, jsonResponse, urlContains } from "../../test/helpers";
import { showError, showSuccess } from "../components";
import type { Bill } from "../types/transaction";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

const thisMonth = new Date().toISOString().slice(0, 7);
const monthName = new Date(`${thisMonth}-01T00:00:00Z`).toLocaleDateString("en", { month: "long", timeZone: "UTC" });

function buildBill(overrides: Partial<Bill> = {}): Bill {
  return {
    id: 1,
    vendor: "Netflix",
    expectedAmount: 150000,
    expectedInterval: "monthly",
    nextDueDate: `${thisMonth}-15`,
    lastReminderSentForDueDate: null,
    ...overrides,
  };
}

const dayButton = (day: number, vendor?: string) => screen.getByRole("button", { name: new RegExp(`^${day} ${monthName}${vendor ? `: ${vendor}` : ""}`) });
const panel = () => screen.getByRole("complementary", { name: "Selected day" });

describe("Bills", () => {
  test("shows a loading block, then the calendar with the bill on its day", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill()]) }]);
    renderWithProviders(<Bills />);
    expect(screen.getByTestId("bills-skeleton")).toBeInTheDocument();
    expect((await screen.findAllByText("Netflix")).length).toBeGreaterThan(0);
    expect(screen.getByText(`${monthName} at a glance.`)).toBeInTheDocument();
    expect(dayButton(15, "Netflix")).toBeInTheDocument();
  });

  test("shows the draft's empty state with an Add bill action when there are no bills", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([]) }]);
    renderWithProviders(<Bills />);
    const title = await screen.findByText("A clear place for your next bill.");
    expect(title.closest(".empty-state")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "Add bill" })).toHaveLength(1);
  });

  test("creating a bill with a missing or malformed due date is rejected client-side", async () => {
    const spy = mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([]) }]);
    renderWithProviders(<Bills />);
    await userEvent.click(await screen.findByRole("button", { name: "Add bill" }));
    const drawer = screen.getByRole("dialog", { name: "Add a bill" });
    await userEvent.type(within(drawer).getByLabelText(/vendor/i), "Spotify");
    await userEvent.type(within(drawer).getByLabelText(/expected amount/i), "500");
    await userEvent.clear(within(drawer).getByLabelText(/next due date/i));
    await userEvent.click(within(drawer).getByRole("button", { name: "Save bill" }));
    expect(await screen.findByText(/valid.*date/i)).toBeInTheDocument();
    expect(spy.mock.calls.every(([, init]) => (init?.method ?? "GET") !== "POST")).toBe(true);
  });

  test("creating a bill converts the typed rupee amount to cents before posting", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([]) },
      { test: urlContains("/api/bills", "POST"), respond: () => jsonResponse(buildBill({ id: 9, vendor: "Spotify" }), 201) },
    ]);
    renderWithProviders(<Bills />);
    await userEvent.click(await screen.findByRole("button", { name: "Add bill" }));
    const drawer = screen.getByRole("dialog", { name: "Add a bill" });
    await userEvent.type(within(drawer).getByLabelText(/vendor/i), "Spotify");
    await userEvent.type(within(drawer).getByLabelText(/expected amount/i), "500");
    await userEvent.clear(within(drawer).getByLabelText(/expected interval/i));
    await userEvent.type(within(drawer).getByLabelText(/expected interval/i), "monthly");
    await userEvent.clear(within(drawer).getByLabelText(/next due date/i));
    await userEvent.type(within(drawer).getByLabelText(/next due date/i), "2026-12-01");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save bill" }));
    await vi.waitFor(() => {
      const postCall = spy.mock.calls.find(([, init]) => init?.method === "POST");
      expect(postCall).toBeDefined();
      expect(JSON.parse(postCall![1]!.body as string)).toEqual({ vendor: "Spotify", expectedAmount: 50000, expectedInterval: "monthly", nextDueDate: "2026-12-01" });
    });
  });

  test("editing a bill pre-fills the rupee value and converts back to cents on save", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ id: 1, expectedAmount: 150000 })]) },
      { test: urlContains("/api/bills/1", "PATCH"), respond: () => jsonResponse(buildBill({ id: 1, expectedAmount: 250000 })) },
    ]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(dayButton(15, "Netflix"));
    await userEvent.click(within(panel()).getByRole("button", { name: "Edit" }));
    const drawer = screen.getByRole("dialog", { name: "Edit Netflix" });
    const amount = within(drawer).getByLabelText(/expected amount/i) as HTMLInputElement;
    expect(amount.value).toBe("1500");
    await userEvent.clear(amount);
    await userEvent.type(amount, "2500");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save bill" }));
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Bill updated"));
    const patch = spy.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(patch[1]!.body as string).expectedAmount).toBe(250000);
  });

  test("editing a bill's next due date calls PATCH and toasts success", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ id: 1 })]) },
      { test: urlContains("/api/bills/1", "PATCH"), respond: () => jsonResponse(buildBill({ id: 1, nextDueDate: "2026-12-15" })) },
    ]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(dayButton(15, "Netflix"));
    await userEvent.click(within(panel()).getByRole("button", { name: "Edit" }));
    const drawer = screen.getByRole("dialog", { name: "Edit Netflix" });
    await userEvent.clear(within(drawer).getByLabelText(/next due date/i));
    await userEvent.type(within(drawer).getByLabelText(/next due date/i), "2026-12-15");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save bill" }));
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledOnce());
    expect(spy.mock.calls.some(([url, init]) => String(url).includes("/api/bills/1") && init?.method === "PATCH")).toBe(true);
  });

  test("deleting a bill asks for confirmation before calling delete", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ id: 1 })]) },
      { test: urlContains("/api/bills/1", "DELETE"), respond: () => new Response(null, { status: 204 }) },
    ]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(dayButton(15, "Netflix"));
    await userEvent.click(within(panel()).getByRole("button", { name: "Edit" }));
    const drawer = screen.getByRole("dialog", { name: "Edit Netflix" });
    await userEvent.click(within(drawer).getByRole("button", { name: "Delete bill" }));
    expect(spy.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(within(drawer).getByText("Delete the Netflix bill?")).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: /confirm/i }));
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Bill deleted"));
    expect(spy.mock.calls.some(([url, init]) => String(url).includes("/api/bills/1") && init?.method === "DELETE")).toBe(true);
  });

  test("[Review Focus] a failed page load shows the error block and toasts once", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => new Response("fail", { status: 500 }) }]);
    renderWithProviders(<Bills />);
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByText("We could not load your bills.")).toBeInTheDocument();
    await vi.waitFor(() => expect(showError).toHaveBeenCalledOnce());
  });

  test("[break-ui] a long vendor name and a huge expected amount render in full", async () => {
    const longVendor = "Senior Product Design Engineer Platform Infrastructure Holdings Insurance Co.";
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ vendor: longVendor, expectedAmount: 99999999 })]) }]);
    renderWithProviders(<Bills />);
    expect((await screen.findAllByText(longVendor)).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^15 ${monthName}: Senior`) }));
    expect(within(panel()).getByText(/Rs\. 999,999\.99/)).toBeInTheDocument();
  });
});

describe("Bills calendar", () => {
  test("picking a day shows that day's bills in the side panel", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([
      buildBill({ id: 1, vendor: "Netflix", nextDueDate: `${thisMonth}-15` }),
      buildBill({ id: 2, vendor: "PTCL", nextDueDate: `${thisMonth}-21` }),
    ]) }]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    const day = dayButton(15, "Netflix");
    await userEvent.click(day);
    expect(day).toHaveAttribute("aria-pressed", "true");
    expect(within(panel()).getByText("Netflix")).toBeInTheDocument();
    expect(within(panel()).queryByText("PTCL")).not.toBeInTheDocument();
    await userEvent.click(dayButton(3));
    expect(within(panel()).getByText("Nothing due on this day.")).toBeInTheDocument();
    await userEvent.click(dayButton(21, "PTCL"));
    expect(within(panel()).getByText("PTCL")).toBeInTheDocument();
  });

  test("a monthly bill is expected again next month, marked as expected rather than saved", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ expectedInterval: "monthly" })]) }]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    const rail = within(screen.getByRole("navigation", { name: "Month" })).getAllByRole("button");
    await userEvent.click(rail[3]);
    expect(screen.getByRole("button", { name: /^15 .*: Netflix \(expected\)/ })).toBeInTheDocument();
    await userEvent.click(rail[2]);
    expect(dayButton(15, "Netflix")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\(expected\)/ })).not.toBeInTheDocument();
  });

  test("a bill with an interval we cannot read is placed only on its saved date", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ expectedInterval: "whenever" })]) }]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Month" })).getAllByRole("button")[3]);
    expect(screen.queryByRole("button", { name: /Netflix/ })).not.toBeInTheDocument();
  });

  test("'Add bill on this day' opens the form with that day's date", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill()]) }]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(dayButton(21));
    await userEvent.click(screen.getByRole("button", { name: "Add bill on this day" }));
    const drawer = screen.getByRole("dialog", { name: "Add a bill" });
    expect(within(drawer).getByLabelText(/next due date/i)).toHaveValue(`${thisMonth}-21`);
  });

  test("a saved date that has passed is marked as passed, not as paid or unpaid", async () => {
    mockFetch([{ test: urlContains("/api/bills", "GET"), respond: () => jsonResponse([buildBill({ nextDueDate: `${thisMonth}-01`, expectedInterval: "whenever" })]) }]);
    renderWithProviders(<Bills />);
    await screen.findAllByText("Netflix");
    await userEvent.click(dayButton(1, "Netflix"));
    const today = new Date().getUTCDate();
    expect(within(panel()).getByText(today > 1 ? "This date has passed" : "Due today")).toBeInTheDocument();
    expect(screen.queryByText(/paid/i)).not.toBeInTheDocument();
  });
});
