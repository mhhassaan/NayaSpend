import { screen, waitFor, within, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { Dashboard } from "./Dashboard";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { currentMonth, shiftMonth, daysIn, monthName } from "../components/dashboard/model";
const month = currentMonth();
function setup(options: {
  empty?: boolean;
  fail?: boolean;
  pending?: boolean;
  auxiliaryFail?: boolean;
} = {}) {
  let fail = options.fail;
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/trends") {
      if (options.pending) return new Promise<Response>(() => {});
      if (fail) return jsonResponse({}, 500);
      return jsonResponse({
        month: url.searchParams.get("month"),
        spentCents: options.empty ? 0 : 30000,
        receivedCents: options.empty ? 0 : 60000,
        byCategory: options.empty ? [] : [{
          category: "Food & Dining",
          totalCents: 20000
        }, {
          category: "Transport",
          totalCents: 10000
        }],
        hasData: !options.empty,
        biggestPurchase: options.empty ? null : {
          vendorRaw: "Chai house",
          amountCents: -20000
        }
      });
    }
    if (options.auxiliaryFail) return jsonResponse({}, 500);
    if (url.pathname.endsWith("/history")) return jsonResponse({
      months: Array.from({
        length: 12
      }, (_, i) => ({
        month: `${month.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`,
        spentCents: options.empty ? 0 : 12000,
        receivedCents: 0,
        byCategory: [],
        hasData: !options.empty
      }))
    });
    if (url.pathname.endsWith("/daily")) return jsonResponse({
      days: Array.from({
        length: daysIn(month)
      }, (_, i) => ({
        date: `${url.searchParams.get("month")}-${String(i + 1).padStart(2, "0")}`,
        spentCents: i === 0 ? 30000 : 0,
        receivedCents: 0,
        count: i === 0 ? 2 : 0
      }))
    });
    if (url.pathname.endsWith("/years")) return jsonResponse({
      years: options.empty ? [] : [{
        year: month.slice(0, 4),
        spentCents: 30000,
        receivedCents: 60000
      }]
    });
    if (url.pathname.endsWith("/budgets")) return jsonResponse([{
      id: 1,
      category: "Food & Dining",
      limitAmount: 25000,
      periodType: "monthly"
    }]);
    if (url.pathname.endsWith("/bills")) return jsonResponse([{
      id: 1,
      vendor: "Electricity",
      expectedAmount: 50000,
      nextDueDate: `${month}-28`
    }]);
    if (url.pathname.endsWith("/transactions")) return jsonResponse(options.empty ? [] : [{
      id: 1,
      amount: -20000,
      date: `${month}-01`,
      vendorRaw: "Chai house",
      category: "Food & Dining",
      reviewStatus: "committed",
      deletedAt: null,
      dedupGroupId: null,
      dedupResolution: null
    }, {
      id: 2,
      amount: -10000,
      date: `${month}-02`,
      vendorRaw: "Ride home",
      category: "Transport",
      reviewStatus: "committed",
      deletedAt: null,
      dedupGroupId: null,
      dedupResolution: null
    }, {
      id: 3,
      amount: -99999,
      date: `${month}-03`,
      vendorRaw: "Discarded duplicate",
      category: "Transport",
      reviewStatus: "committed",
      dedupResolution: "discarded"
    }]);
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetch);
  renderWithProviders(<Dashboard />);
  return {
    fetch,
    recover: () => {
      fail = false;
    }
  };
}
describe("Dashboard", () => {
  test("respects reduced motion and live preference changes", async () => {
    const listeners: (() => void)[] = [];
    const media = {
      matches: true,
      addEventListener: vi.fn((_event: string, fn: () => void) => {
        listeners.push(fn);
      }),
      removeEventListener: vi.fn()
    };
    vi.stubGlobal("matchMedia", () => media);
    setup();
    await screen.findByRole("region", {
      name: "Monthly spending overview"
    });
    expect(document.querySelector(".ns-dashboard")).toHaveAttribute("data-reduced-motion", "true");
    media.matches = false;
    fireEvent(window, new Event("change"));
    act(() => listeners.forEach(fn => fn()));
    await waitFor(() => expect(document.querySelector(".ns-dashboard")).toHaveAttribute("data-reduced-motion", "false"));
  });
  test("shows loading skeleton", () => {
    setup({
      pending: true
    });
    expect(screen.getByTestId("dashboard-skeleton")).toBeInTheDocument();
  });
  test("recovers from an error using retry", async () => {
    const s = setup({
      fail: true
    });
    await screen.findByRole("alert");
    s.recover();
    await userEvent.click(screen.getByRole("button", {
      name: "Retry"
    }));
    expect(await screen.findByRole("region", {
      name: "Monthly spending overview"
    })).toBeInTheDocument();
  });
  test("first run has transparent art and exact next step", async () => {
    setup({
      empty: true
    });
    expect(await screen.findByRole("heading", {
      name: /Welcome/
    })).toBeInTheDocument();
    expect(screen.getByRole("link", {
      name: "Add your first transaction"
    })).toHaveAttribute("href", "/log-transaction");
    expect(screen.getByText(/Next step: enter the merchant/)).toBeInTheDocument();
    expect(screen.getByAltText("A wallet beside an empty calendar").getAttribute("src")).toContain("empty-month-t.webp");
  });
  test("month chips and keyboard select months without arrows", async () => {
    const {
      fetch
    } = setup();
    await screen.findByRole("region", {
      name: "Monthly spending overview"
    });
    const rail = screen.getByRole("tablist", {
      name: "Dashboard month"
    });
    const target = shiftMonth(month, month.endsWith("01") ? 1 : -1);
    await userEvent.click(within(rail).getByRole("tab", {
      name: `${monthName(target)} ${target.slice(0, 4)}`
    }));
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes(`month=${target}`))).toBe(true));
    const selected = within(rail).getByRole("tab", {
      selected: true
    });
    selected.focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(within(rail).getByRole("tab", {
      selected: true
    })).toHaveAttribute("data-month", shiftMonth(target, 1)));
    expect(rail.textContent).not.toMatch(/[\u2190\u2192\u2197]/);
  });
  test("glance cards answer a question and open the tab with the detail", async () => {
    setup();
    const plan = await screen.findByRole("button", {
      name: /Left in the plan/
    });
    expect(plan).toHaveTextContent("Rs. 50.00");
    await userEvent.click(plan);
    expect(screen.getByRole("tab", {
      name: "Categories"
    })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", {
      name: "Where it went"
    })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {
      name: /Next bill/
    }));
    expect(screen.getByRole("tab", {
      name: "Bills"
    })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Electricity")).toBeInTheDocument();
    expect(document.querySelector(".ns-calm-glance")?.textContent).not.toMatch(/[\u2190\u2192\u2197]/);
  });
  test("tabs switch with arrow keys and keep one panel", async () => {
    setup();
    const first = await screen.findByRole("tab", {
      name: "Everyday"
    });
    expect(first).toHaveAttribute("aria-selected", "true");
    first.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", {
      name: "Categories"
    })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", {
      name: "Bills"
    })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });
  test("donut slice and legend explain a category", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", {
      name: "Categories"
    }));
    const slice = await screen.findByRole("button", {
      name: /Food & Dining: Rs/
    });
    await userEvent.click(slice);
    expect(screen.getByText(/Food & Dining accounts for/)).toHaveTextContent("67%");
    const row = screen.getByRole("button", {
      name: /Food & Dining Close to limit/
    });
    expect(row).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "false");
  });
  test("day, month, year panels and calendar running total", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", {
      name: "Days"
    }));
    await screen.findByRole("heading", {
      name: "A day at a time"
    });
    await userEvent.click(await screen.findByRole("button", {
      name: new RegExp(`${month}-01:.*2 transactions`)
    }));
    expect(screen.getByText("Running month total: Rs. 300.00")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", {
      name: "Month"
    }));
    expect(screen.getByRole("heading", {
      name: /month by month/
    })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", {
      name: "Year"
    }));
    expect(screen.getByRole("heading", {
      name: "The bigger picture"
    })).toBeInTheDocument();
  });
  test("the everyday feed excludes discarded duplicates and highlights newest", async () => {
    setup();
    const heading = await screen.findByRole("heading", {
      name: "The everyday things."
    });
    const feed = heading.closest(".ns-feed") as HTMLElement;
    expect(await within(feed).findByText("Ride home")).toBeInTheDocument();
    expect(feed.querySelector(".ns-newest")).toHaveTextContent("Ride home");
    expect(within(feed).queryByText("Discarded duplicate")).not.toBeInTheDocument();
  });
  test("comparison loads previous month and supports choosing another", async () => {
    const {
      fetch
    } = setup();
    await screen.findByRole("region", {
      name: "Monthly spending overview"
    });
    await userEvent.click(screen.getByRole("button", {
      name: "Compare months"
    }));
    const panel = screen.getByRole("region", {
      name: "Compare months"
    });
    expect(await within(panel).findByText("What changed by category")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).includes(`month=${shiftMonth(month, -1)}`))).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Compare with"), {
      target: {
        value: "2024-02"
      }
    });
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes("month=2024-02"))).toBe(true));
    await userEvent.click(within(panel).getByRole("button", {
      name: "Close comparison"
    }));
    await waitFor(() => expect(screen.queryByRole("region", {
      name: "Compare months"
    })).not.toBeInTheDocument());
  });
  test("keeps share recap and quick action routes", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", {
      name: "Share your month"
    }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("link", {
      name: "+ Add transaction"
    })).toHaveAttribute("href", "/log-transaction");
    expect(screen.getByRole("link", {
      name: "Upload statement"
    })).toHaveAttribute("href", "/statement-upload");
  });
  test("auxiliary failures remain explicit and do not block the hero", async () => {
    setup({
      auxiliaryFail: true
    });
    await screen.findByRole("region", {
      name: "Monthly spending overview"
    });
    expect(screen.getByRole("button", {
      name: "Retry budgets"
    })).toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Retry bills"
    })).toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Retry transactions"
    })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("tab", {
      name: "Days"
    }));
    expect(screen.getByRole("button", {
      name: "Retry day totals"
    })).toBeInTheDocument();
  });
});
