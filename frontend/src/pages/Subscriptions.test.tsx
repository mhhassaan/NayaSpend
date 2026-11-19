import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { Subscriptions } from "./Subscriptions";
import type { SubscriptionData, SubscriptionRow } from "../api/subscriptions";
import { jsonResponse, mockFetch, renderWithProviders, urlContains } from "../../test/helpers";

vi.mock("../components", async importOriginal => ({ ...await importOriginal<typeof import("../components")>(), showSuccess: vi.fn(), showError: vi.fn() }));
function row(overrides: Partial<SubscriptionRow> = {}): SubscriptionRow {
  return { id: 1, displayName: "Netflix", kind: "subscription", status: "active", amountCents: 150000, interval: "monthly", nextDueDate: "2026-11-24", firstSeenOn: "2026-10-24", lastChargedOn: "2026-10-24", trialEndsOn: null, source: "known_vendor", convertedFromTrial: 0, cardLabel: null, authorizedOn: null, daysUntilDue: 5, overdue: false, daysSinceAuthorized: 26, daysLeft: null, chargeHistory: [{ date: "2026-10-24", amountCents: 150000 }], ...overrides };
}
const trial = () => row({ id: 2, displayName: "GitHub", kind: "trial", status: "watching", amountCents: null, interval: null, nextDueDate: null, lastChargedOn: null, firstSeenOn: "2026-11-15", authorizedOn: "2026-11-15", daysSinceAuthorized: 4, cardLabel: "Visa Virtual-6548", chargeHistory: [] });
function data(overrides: Partial<SubscriptionData> = {}): SubscriptionData {
  return { connected: true, summary: { activeCount: 0, trialCount: 0, trialsEndingSoonCount: 0, monthlyEquivalentCents: 0, nextDue: null, dueNext7DaysCents: 0 }, subscriptions: [], trials: [], ended: [], ...overrides };
}
describe("Subscriptions", () => {
  test("loading skeleton then nothing detected with history scan", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions", "GET"), respond: () => jsonResponse(data()) }]);
    renderWithProviders(<Subscriptions />);
    expect(screen.getByTestId("subscriptions-skeleton")).toBeInTheDocument();
    expect(await screen.findByText(/nothing detected yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scan my history" })).toBeInTheDocument();
  });
  test("disconnected empty state offers connection", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions"), respond: () => jsonResponse(data({ connected: false })) }]);
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "/capture-health");
    expect(screen.queryByRole("button", { name: "Scan my history" })).not.toBeInTheDocument();
  });
  test("all clear differs from nothing detected", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions"), respond: () => jsonResponse(data({ ended: [row({ status: "dismissed" })] })) }]);
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByText(/all clear/i)).toBeInTheDocument();
  });
  test("populated list shows money, due dates, authorization and elapsed progress", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions"), respond: () => jsonResponse(data({ subscriptions: [row()], trials: [trial()], summary: { activeCount: 1, trialCount: 1, trialsEndingSoonCount: 0, monthlyEquivalentCents: 150000, nextDue: { name: "Netflix", date: "2026-11-24", amountCents: 150000 }, dueNext7DaysCents: 150000 } })) }]);
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByText(/You pay about Rs. 1,500.00 a month across 1 subscription/)).toBeInTheDocument();
    expect(screen.getByText("Due in 5 days · 24 Nov")).toBeInTheDocument();
    expect(screen.getByText("Authorized 4 days ago on Visa Virtual-6548")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Netflix cycle elapsed" })).toBeInTheDocument();
  });
  test.each([
    ["Not a trial", { status: "dismissed" }],
    ["14 days", { trialDays: 14 }],
    ["Convert to subscription", { kind: "subscription", status: "active" }],
  ])("%s sends the expected update", async (label, expected) => {
    const spy = mockFetch([
      { test: urlContains("/api/subscriptions", "GET"), respond: () => jsonResponse(data({ trials: [trial()] })) },
      { test: urlContains("/api/subscriptions/2", "PATCH"), respond: () => jsonResponse(trial()) },
    ]);
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: label }));
    await waitFor(() => {
      const call = spy.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(call).toBeDefined();
      expect(JSON.parse(call![1]!.body as string)).toEqual(expected);
      expect(call![1]!.credentials).toBe("include");
    });
  });
  test("known trial end shows days left and progress", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions"), respond: () => jsonResponse(data({ trials: [row({ ...trial(), trialEndsOn: "2026-11-28", daysLeft: 9 })] })) }]);
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByText("Ends in 9 days")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "GitHub cycle elapsed" })).toBeInTheDocument();
  });
  test("edit converts rupees to minor units", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/subscriptions", "GET"), respond: () => jsonResponse(data({ subscriptions: [row()] })) },
      { test: urlContains("/api/subscriptions/1", "PATCH"), respond: () => jsonResponse(row()) },
    ]);
    renderWithProviders(<Subscriptions />);
    await userEvent.click((await screen.findByText("Netflix")).closest("summary")!);
    await userEvent.clear(screen.getByLabelText("Amount (Rs.)"));
    await userEvent.type(screen.getByLabelText("Amount (Rs.)"), "2000.50");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(JSON.parse(spy.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body as string).amountCents).toBe(200050));
  });
  test("history scan follows pages then refreshes", async () => {
    let page = 0;
    const spy = mockFetch([
      { test: urlContains("/api/subscriptions", "GET"), respond: () => jsonResponse(data()) },
      { test: urlContains("/api/subscriptions/rescan", "POST"), respond: () => jsonResponse({ fetched: 2, newAuthorizations: 1, nextPageToken: ++page === 1 ? "next" : null }) },
      { test: urlContains("/api/subscriptions/refresh", "POST"), respond: () => jsonResponse({ detected: 2 }) },
    ]);
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: "Scan my history" }));
    expect(await screen.findByText("Scan complete · 4 emails checked")).toBeInTheDocument();
    const calls = spy.mock.calls.filter(([url]) => String(url).includes("/rescan"));
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1][1]!.body as string)).toEqual({ pageToken: "next" });
    expect(spy.mock.calls.some(([url]) => String(url).includes("/refresh"))).toBe(true);
  });
  test("load failure offers retry", async () => {
    mockFetch([{ test: urlContains("/api/subscriptions"), respond: () => new Response("failed", { status: 500 }) }]);
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
