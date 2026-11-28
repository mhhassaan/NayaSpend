import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { Budgets } from "./Budgets";
import { renderWithProviders, mockFetch, jsonResponse, urlContains } from "../../test/helpers";
import { showError, showSuccess } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

const thisMonth = () => new Date().toISOString().slice(0, 7);

function trendsResponse(extra: Partial<{ month: string; spentCents: number; byCategory: { category: string; totalCents: number }[] }> = {}) {
  return {
    month: thisMonth(),
    spentCents: 8000,
    receivedCents: 0,
    byCategory: [{ category: "Coffee", totalCents: 8000 }],
    hasData: true,
    ...extra,
  };
}

const coffeeBudget = { id: 1, category: "Coffee", limitAmount: 10000, periodType: "monthly", lastAlertedThreshold: null, lastAlertedPeriodStart: null };

describe("Budgets", () => {
  test("shows a loading block, then the plan with spent-of-plan figures", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
    ]);
    renderWithProviders(<Budgets />);
    expect(screen.getByTestId("budgets-skeleton")).toBeInTheDocument();
    expect((await screen.findAllByText("Coffee")).length).toBeGreaterThan(0);
    expect(screen.getByText(/80%/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Your plan for/ })).toBeInTheDocument();
    expect(screen.getByText("The month, in context.")).toBeInTheDocument();
  });

  test("shows the draft's empty state with an Add a plan action when there are no budgets", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
    ]);
    renderWithProviders(<Budgets />);
    const title = await screen.findByText("Start with a plan that fits.");
    expect(title.closest(".empty-state")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "Add a plan" })).toHaveLength(1);
  });

  test("creating a budget with a non-positive limit is rejected client-side with a plain-language message", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
    ]);
    renderWithProviders(<Budgets />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a plan" }));
    const drawer = screen.getByRole("dialog", { name: "Add a plan" });
    await userEvent.selectOptions(within(drawer).getByLabelText(/category/i), "Groceries");
    await userEvent.type(within(drawer).getByLabelText(/monthly plan/i), "0");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save plan" }));
    expect(await screen.findByText(/enter a limit greater than zero/i)).toBeInTheDocument();
    expect(spy.mock.calls.every(([, init]) => (init?.method ?? "GET") !== "POST")).toBe(true);
  });

  test("creating a budget converts the typed rupee amount to cents before posting", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
      { test: urlContains("/api/budgets", "POST"), respond: () => jsonResponse({ id: 1, category: "Rent", limitAmount: 500000, periodType: "monthly" }, 201) },
    ]);
    renderWithProviders(<Budgets />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a plan" }));
    const drawer = screen.getByRole("dialog", { name: "Add a plan" });
    await userEvent.selectOptions(within(drawer).getByLabelText(/category/i), "Groceries");
    await userEvent.type(within(drawer).getByLabelText(/monthly plan/i), "5000");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save plan" }));
    await vi.waitFor(() => {
      const postCall = spy.mock.calls.find(([, init]) => init?.method === "POST");
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall![1]!.body as string);
      expect(body.limitAmount).toBe(500000);
      expect(body.category).toBe("Groceries");
    });
  });

  test("[break-ui] spending past the limit shows a percentage over 100% instead of clamping or breaking", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse({ spentCents: 14200, byCategory: [{ category: "Coffee", totalCents: 14200 }] })) },
    ]);
    renderWithProviders(<Budgets />);
    expect(await screen.findByText(/142%/)).toBeInTheDocument();
    expect(screen.getByText(/above plan/)).toBeInTheDocument();
  });

  test("[Review Focus] a failed page load shows the error block and toasts once", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => new Response("fail", { status: 500 }) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
    ]);
    renderWithProviders(<Budgets />);
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByText("We could not load your budgets.")).toBeInTheDocument();
    await vi.waitFor(() => expect(showError).toHaveBeenCalledOnce());
  });

  test("deleting a budget asks for confirmation before calling delete", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
      { test: urlContains("/api/budgets/1", "DELETE"), respond: () => new Response(null, { status: 204 }) },
    ]);
    renderWithProviders(<Budgets />);
    await screen.findAllByText("Coffee");
    await userEvent.click(document.querySelector("[data-budget-id='1']") as HTMLElement);
    const drawer = screen.getByRole("dialog", { name: "Coffee plan" });
    await userEvent.click(within(drawer).getByRole("button", { name: "Delete this plan" }));
    expect(spy.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(within(drawer).getByText("Delete the Coffee budget?")).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: /confirm/i }));
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledOnce());
    expect(spy.mock.calls.some(([url, init]) => String(url).includes("/api/budgets/1") && init?.method === "DELETE")).toBe(true);
  });

  test("changing a plan from its drawer patches the new limit in cents", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
      { test: urlContains("/api/budgets/1", "PATCH"), respond: () => jsonResponse({ ...coffeeBudget, limitAmount: 25000 }) },
    ]);
    renderWithProviders(<Budgets />);
    await screen.findAllByText("Coffee");
    await userEvent.click(document.querySelector("[data-budget-id='1']") as HTMLElement);
    const drawer = screen.getByRole("dialog", { name: "Coffee plan" });
    const input = within(drawer).getByLabelText("Edit limit for Coffee");
    await userEvent.clear(input);
    await userEvent.type(input, "250");
    await userEvent.click(within(drawer).getByRole("button", { name: "Save plan" }));
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Budget updated"));
    const patch = spy.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(patch[1]!.body as string)).toEqual({ limitAmount: 25000 });
  });

  test("a plan's drawer lists this month's captured purchases in its category", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
      { test: urlContains("/api/transactions", "GET"), respond: () => jsonResponse([
        { id: 1, amount: -3000, date: `${thisMonth()}-02`, vendorRaw: "Gloria Jeans", vendorNormalized: "gloria jeans", category: "Coffee", source: "gmail_email", provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null },
        { id: 2, amount: -500, date: `${thisMonth()}-03`, vendorRaw: "Elsewhere", vendorNormalized: "elsewhere", category: "Health", source: "gmail_email", provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null },
      ]) },
    ]);
    renderWithProviders(<Budgets />);
    await screen.findAllByText("Coffee");
    await vi.waitFor(async () => {
      await userEvent.click(document.querySelector("[data-budget-id='1']") as HTMLElement);
      expect(within(screen.getByRole("dialog", { name: "Coffee plan" })).getByText("Gloria Jeans")).toBeInTheDocument();
    });
    expect(within(screen.getByRole("dialog", { name: "Coffee plan" })).queryByText("Elsewhere")).not.toBeInTheDocument();
  });

  test("the month rail loads another month's spending", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
    ]);
    renderWithProviders(<Budgets />);
    await screen.findAllByText("Coffee");
    const rail = screen.getByRole("navigation", { name: "Month" });
    const buttons = within(rail).getAllByRole("button");
    expect(buttons).toHaveLength(6);
    expect(buttons[5]).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(buttons[3]);
    expect(buttons[3]).toHaveAttribute("aria-pressed", "true");
    await vi.waitFor(() => {
      const trendCalls = spy.mock.calls.filter(([url]) => String(url).includes("/api/trends"));
      expect(trendCalls.length).toBeGreaterThan(1);
    });
  });

  test("spending outside any plan offers to start one, preselecting that category", async () => {
    mockFetch([
      { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([coffeeBudget]) },
      { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse({ byCategory: [{ category: "Coffee", totalCents: 8000 }, { category: "Groceries", totalCents: 12000 }] })) },
    ]);
    renderWithProviders(<Budgets />);
    const section = await screen.findByRole("region", { name: "Spending outside a plan" });
    expect(within(section).getByText("Groceries")).toBeInTheDocument();
    await userEvent.click(within(section).getByRole("button", { name: "Add a plan" }));
    const drawer = screen.getByRole("dialog", { name: "Add a plan" });
    expect(within(drawer).getByLabelText("Category")).toHaveValue("Groceries");
  });
});

test("budget creation offers custom categories from loaded budgets", async () => {
  mockFetch([
    { test: urlContains("/api/budgets", "GET"), respond: () => jsonResponse([{ id: 1, category: "Coffee", limitAmount: 10000, periodType: "monthly" }]) },
    { test: urlContains("/api/trends", "GET"), respond: () => jsonResponse(trendsResponse()) },
  ]);
  renderWithProviders(<Budgets />);
  await userEvent.click(await screen.findByRole("button", { name: "Add a plan" }));
  const drawer = screen.getByRole("dialog", { name: "Add a plan" });
  await userEvent.selectOptions(within(drawer).getByLabelText("Category"), "Coffee");
  expect(within(drawer).getByLabelText("Category")).toHaveValue("Coffee");
});
