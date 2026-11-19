import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Account } from "./Account";
import { jsonResponse, mockFetch, renderWithProviders, urlContains } from "../../test/helpers";
import { resetDisplayFromStorage } from "../lib/display";
import type { AccountData } from "../api/account";

vi.mock("../components/ToastProvider", () => ({ showSuccess: vi.fn(), showError: vi.fn(), ToastProvider: () => null }));
import { showError, showSuccess } from "../components/ToastProvider";

const base: AccountData = {
  profile: { id: 7, email: "muhammad@example.com", displayName: "Muhammad", avatarUrl: null, createdAt: "2026-11-01T10:00:00.000Z" },
  gmail: { status: "connected", lastSuccessfulRun: new Date(Date.now() - 2 * 3600e3).toISOString(), errorType: null, errorDetail: null },
  notifications: { budgetAlerts: true, billReminders: true, captureProblems: true, trialCheckins: false },
  sessions: [
    { handle: "aaaa1111aaaa1111", device: "Chrome on Windows", createdAt: new Date().toISOString(), expiresAt: "2099-01-01T00:00:00.000Z", current: true },
    { handle: "bbbb2222bbbb2222", device: "Safari on iPhone", createdAt: new Date(Date.now() - 2 * 864e5).toISOString(), expiresAt: "2099-01-01T00:00:00.000Z", current: false },
  ],
  rules: [{ id: 3, vendor: "kolachi", category: "Food" }],
};
const withData = (over: Partial<AccountData> = {}) => ({ ...base, ...over });
const get = (data = base) => ({ test: urlContains("/account", "GET"), respond: () => jsonResponse(data) });
const tabs = () => screen.getByRole("tablist", { name: "Account sections" });
const openTab = (name: RegExp | string) => userEvent.click(within(tabs()).getByRole("tab", { name }));

describe("Account page", () => {
  beforeEach(() => { vi.mocked(showSuccess).mockClear(); vi.mocked(showError).mockClear(); localStorage.clear(); resetDisplayFromStorage(); });
  afterEach(() => vi.unstubAllGlobals());

  test("shows who you are, the section tabs, and the bento card", async () => {
    mockFetch([get()]);
    renderWithProviders(<Account />);
    expect(await screen.findByText("Signed in with Google")).toBeInTheDocument();
    expect(screen.getAllByText("muhammad@example.com").length).toBeGreaterThan(0);
    for (const label of ["Profile", "Gmail connection", "Notifications", "Appearance", "Devices", "Remembered categories", "Data and privacy"]) {
      expect(within(tabs()).getByRole("tab", { name: label })).toBeInTheDocument();
    }
    expect(screen.getAllByText("Yours to change, any time.").length).toBeGreaterThan(0);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("From your Google account");
  });

  test("a tab can be opened by link (?tab=gmail)", async () => {
    mockFetch([get()]);
    renderWithProviders(<Account />, { initialEntries: ["/account?tab=gmail"] });
    expect(await screen.findByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(within(tabs()).getByRole("tab", { name: "Gmail connection" })).toHaveAttribute("aria-selected", "true");
  });

  test("a failed load explains what happened and can retry", async () => {
    let calls = 0;
    mockFetch([{ test: urlContains("/account", "GET"), respond: () => (++calls === 1 ? jsonResponse({ error: { code: "internal_error", message: "Something broke on our side. We logged it — try again in a minute." } }, 500) : jsonResponse(base)) }]);
    renderWithProviders(<Account />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Something broke on our side/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Signed in with Google")).toBeInTheDocument();
  });

  describe("Gmail", () => {
    test("needs reconnect: shows the reason and a Reconnect link", async () => {
      mockFetch([get(withData({ gmail: { status: "needs_reconnect", lastSuccessfulRun: null, errorType: "token_revoked", errorDetail: "invalid_grant: Token has been expired or revoked." } }))]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=gmail"] });
      const link = await screen.findByRole("link", { name: "Reconnect Gmail" });
      expect(link.getAttribute("href")).toMatch(/\/auth\/gmail\/reconnect$/);
      expect(screen.getByText(/expired or was revoked/)).toBeInTheDocument();
      expect(screen.getByText(/invalid_grant/)).toBeInTheDocument();
    });

    test("not connected: offers Connect Gmail", async () => {
      mockFetch([get(withData({ gmail: { status: "not_connected", lastSuccessfulRun: null, errorType: null, errorDetail: null } }))]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=gmail"] });
      expect((await screen.findByRole("link", { name: "Connect Gmail" })).getAttribute("href")).toMatch(/\/auth\/gmail\/connect$/);
    });

    test("disconnect asks first, then calls the API", async () => {
      const spy = mockFetch([get(), { test: urlContains("/account/gmail/disconnect", "POST"), respond: () => new Response(null, { status: 204 }) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=gmail"] });
      await userEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
      expect(spy.mock.calls.some(([u]) => String(u).includes("/gmail/disconnect"))).toBe(false);
      await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Disconnect" }));
      await waitFor(() => expect(spy.mock.calls.some(([u]) => String(u).includes("/gmail/disconnect"))).toBe(true));
      await waitFor(() => expect(showSuccess).toHaveBeenCalledWith(expect.stringMatching(/Gmail disconnected/)));
    });
  });

  describe("notifications", () => {
    test("flipping a switch saves it", async () => {
      const spy = mockFetch([get(), { test: urlContains("/account/notifications", "PATCH"), respond: () => jsonResponse({ ...base.notifications, trialCheckins: true }) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=notifications"] });
      const toggle = await screen.findByRole("switch", { name: "Free-trial check-ins" });
      expect(toggle).toHaveAttribute("aria-checked", "false");
      await userEvent.click(toggle);
      await waitFor(() => {
        const call = spy.mock.calls.find(([u, init]) => String(u).includes("/notifications") && (init as RequestInit)?.method === "PATCH");
        expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ trialCheckins: true });
      });
    });

    test("a failed save puts the switch back and says so", async () => {
      mockFetch([get(), { test: urlContains("/account/notifications", "PATCH"), respond: () => jsonResponse({ error: { code: "internal_error", message: "Something broke on our side. We logged it — try again in a minute." } }, 500) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=notifications"] });
      const toggle = await screen.findByRole("switch", { name: "Budget alerts" });
      await userEvent.click(toggle);
      await waitFor(() => expect(showError).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("switch", { name: "Budget alerts" })).toHaveAttribute("aria-checked", "true"));
    });
  });

  test("appearance: the mode and sidebar choices are saved", async () => {
    mockFetch([get()]);
    renderWithProviders(<Account />, { initialEntries: ["/account?tab=appearance"] });
    await userEvent.click(await screen.findByRole("button", { name: "Dark" }));
    expect(localStorage.getItem("ns-mode")).toBe("dark");
    await userEvent.click(screen.getByRole("button", { name: "Pinned" }));
    expect(localStorage.getItem("ns-sidebar")).toBe("pinned");
  });

  describe("devices", () => {
    test("signs out one other device", async () => {
      const spy = mockFetch([get(), { test: urlContains("/account/sessions/bbbb2222bbbb2222", "DELETE"), respond: () => new Response(null, { status: 204 }) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=devices"] });
      expect(await screen.findByText("This device")).toBeInTheDocument();
      expect(screen.queryAllByRole("button", { name: "Sign out" })).toHaveLength(1); // only the other device has one
      await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await waitFor(() => expect(spy.mock.calls.some(([u, i]) => String(u).includes("bbbb2222bbbb2222") && (i as RequestInit)?.method === "DELETE")).toBe(true));
    });

    test("sign out everywhere else asks first and reports how many", async () => {
      mockFetch([get(), { test: urlContains("/account/sessions/revoke-others", "POST"), respond: () => jsonResponse({ signedOut: 1 }) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=devices"] });
      await userEvent.click(await screen.findByRole("button", { name: "Sign out others" }));
      await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign out others" }));
      await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Signed out 1 other device."));
    });

    test("when only this device is signed in there is nothing to sign out", async () => {
      mockFetch([get(withData({ sessions: [base.sessions[0]] }))]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=devices"] });
      expect(await screen.findByText("Only this device is signed in.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
    });
  });

  test("remembered categories: forget one", async () => {
    const spy = mockFetch([get(), { test: urlContains("/account/rules/3", "DELETE"), respond: () => new Response(null, { status: 204 }) }]);
    renderWithProviders(<Account />, { initialEntries: ["/account?tab=categories"] });
    await userEvent.click(await screen.findByRole("button", { name: "Forget kolachi" }));
    await waitFor(() => expect(spy.mock.calls.some(([u, i]) => String(u).includes("/rules/3") && (i as RequestInit)?.method === "DELETE")).toBe(true));
  });

  test("remembered categories: an empty list says how rules get created", async () => {
    mockFetch([get(withData({ rules: [] }))]);
    renderWithProviders(<Account />, { initialEntries: ["/account?tab=categories"] });
    expect(await screen.findByText(/No remembered categories yet/)).toBeInTheDocument();
  });

  describe("data and privacy", () => {
    test("export links download a CSV or JSON file", async () => {
      mockFetch([get()]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=data"] });
      expect((await screen.findByRole("link", { name: "Download CSV" })).getAttribute("href")).toMatch(/\/account\/export\?format=csv$/);
      expect(screen.getByRole("link", { name: "Download JSON" }).getAttribute("href")).toMatch(/format=json$/);
    });

    test("delete needs the word DELETE before it can be confirmed", async () => {
      const spy = mockFetch([get(), { test: urlContains("/account/data", "DELETE"), respond: () => new Response(null, { status: 204 }) }]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=data"] });
      await userEvent.click(await screen.findByRole("button", { name: "Delete my data…" }));
      const dialog = await screen.findByRole("dialog");
      const confirm = within(dialog).getByRole("button", { name: "Delete everything" });
      expect(confirm).toBeDisabled();
      await userEvent.type(within(dialog).getByLabelText(/Type DELETE to confirm/), "delete");
      expect(confirm).toBeDisabled();
      await userEvent.clear(within(dialog).getByLabelText(/Type DELETE to confirm/));
      await userEvent.type(within(dialog).getByLabelText(/Type DELETE to confirm/), "DELETE");
      expect(confirm).toBeEnabled();
      await userEvent.click(confirm);
      await waitFor(() => {
        const call = spy.mock.calls.find(([u, i]) => String(u).includes("/account/data") && (i as RequestInit)?.method === "DELETE");
        expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ confirm: "DELETE" });
      });
      await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Your data was deleted."));
    });

    test("cancelling the dialog deletes nothing", async () => {
      const spy = mockFetch([get()]);
      renderWithProviders(<Account />, { initialEntries: ["/account?tab=data"] });
      await userEvent.click(await screen.findByRole("button", { name: "Delete my data…" }));
      await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
      expect(spy.mock.calls.every(([, i]) => (i as RequestInit | undefined)?.method !== "DELETE")).toBe(true);
    });
  });
});
