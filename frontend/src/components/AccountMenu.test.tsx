import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppShell } from "./AppShell";
import { resetDisplayFromStorage } from "../lib/display";
import { setSessionUser } from "../lib/session";

function renderShell() {
  return render(<MemoryRouter><AppShell><div>page</div></AppShell></MemoryRouter>);
}

describe("signed-in shell: display and account menu", () => {
  beforeEach(() => { localStorage.clear(); resetDisplayFromStorage(); setSessionUser(null); });
  afterEach(() => { setSessionUser(null); localStorage.clear(); resetDisplayFromStorage(); });

  test("marks <html> with the app theme while mounted, auto-retract by default, and clears it on unmount", () => {
    const { unmount } = renderShell();
    const root = document.documentElement;
    expect(root.dataset.app).toBe("shell");
    expect(root.dataset.sidebar).toBe("rail");
    expect(root.dataset.mode).toBe("light"); // jsdom has no dark preference
    unmount();
    expect(root.dataset.app).toBeUndefined();
  });

  test("shows the signed-in name and email, with an initial for the avatar", () => {
    act(() => setSessionUser({ id: 1, email: "muhammad@example.com", displayName: "Muhammad" }));
    renderShell();
    const button = screen.getByRole("button", { name: "Account menu" });
    expect(within(button).getByText("Muhammad")).toBeInTheDocument();
    expect(within(button).getByText("muhammad@example.com")).toBeInTheDocument();
    expect(button.querySelector(".avatar")).toHaveTextContent("M");
  });

  test("falls back to a generic label before the user is known", () => {
    renderShell();
    expect(within(screen.getByRole("button", { name: "Account menu" })).getByText("Your account")).toBeInTheDocument();
  });

  test("the menu opens, links to account settings, and closes on Escape", async () => {
    renderShell();
    const trigger = screen.getByRole("button", { name: "Account menu" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Account settings" })).toHaveAttribute("href", "/account");
    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("the menu is portaled to <body>, closes on outside click, and Escape returns focus to the trigger", async () => {
    renderShell();
    const trigger = screen.getByRole("button", { name: "Account menu" });
    const menu = document.querySelector(".acct-menu") as HTMLElement;
    expect(menu.parentElement).toBe(document.body);
    expect(trigger.closest(".app-sidebar")?.contains(menu)).toBe(false);
    await userEvent.click(trigger);
    expect(menu).toHaveAttribute("data-open", "true");
    expect(trigger.closest(".acct-wrap")).toHaveAttribute("data-menu-open", "true");
    // clicks inside the portaled menu do not close it
    await userEvent.click(within(menu).getByText("Appearance"));
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByText("page"));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  test("long names stay on one line: title carries the full name and email", () => {
    act(() => setSessionUser({ id: 1, email: "a.very.long.address@subdomain.example.com", displayName: "Muhammad Abdullah Al-Rashid Ibn Long" }));
    renderShell();
    const button = screen.getByRole("button", { name: "Account menu" });
    expect(button).toHaveAttribute("title", "Muhammad Abdullah Al-Rashid Ibn Long (a.very.long.address@subdomain.example.com)");
  });

  test("Light / Dark / Auto switches apply immediately and are remembered", async () => {
    renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const group = screen.getByRole("group", { name: "Appearance" });
    await userEvent.click(within(group).getByRole("button", { name: "Dark" }));
    expect(document.documentElement.dataset.mode).toBe("dark");
    expect(localStorage.getItem("ns-mode")).toBe("dark");
    expect(within(group).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(group).getByRole("button", { name: "Light" }));
    expect(document.documentElement.dataset.mode).toBe("light");
  });

  test("Auto follows the device's dark setting and reacts when it changes", () => {
    let listener: (() => void) | undefined;
    const mq = { matches: true, addEventListener: (_: string, l: () => void) => { listener = l; }, removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", vi.fn(() => mq));
    renderShell();
    expect(document.documentElement.dataset.mode).toBe("dark");
    mq.matches = false;
    act(() => listener?.());
    expect(document.documentElement.dataset.mode).toBe("light");
    vi.unstubAllGlobals();
  });

  test("the sidebar can be pinned or set to auto-retract from the menu", async () => {
    renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const group = screen.getByRole("group", { name: "Sidebar" });
    await userEvent.click(within(group).getByRole("button", { name: "Pinned" }));
    expect(document.documentElement.dataset.sidebar).toBe("pinned");
    await userEvent.click(within(group).getByRole("button", { name: "Auto-retract" }));
    expect(document.documentElement.dataset.sidebar).toBe("rail");
  });

  test("every nav link keeps a readable label for the icon-only rail", () => {
    renderShell();
    for (const label of ["Dashboard", "Transactions", "Dedup Review", "Budgets", "Bills", "Subscriptions", "Capture Health"]) {
      const links = screen.getAllByRole("link", { name: label });
      expect(links.some((l) => l.getAttribute("title") === label)).toBe(true);
    }
  });
});
