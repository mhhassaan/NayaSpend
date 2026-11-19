import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, test } from "vitest";
import { AppShell } from "./AppShell";

describe("AppShell", () => {
  test("mobile navigation keeps five primary links and puts utility pages under More", async () => {
    render(<MemoryRouter><AppShell><div /></AppShell></MemoryRouter>);
    const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
    // The utility links live inside the (closed) More <details>, so they are in
    // the DOM; only the links outside it are the primary tabs.
    const primary = within(nav).getAllByRole("link").filter(link => !link.closest("details"));
    expect(primary).toHaveLength(5);
    expect(within(nav).getByRole("link", { name: "Subscriptions" })).toHaveAttribute("href", "/subscriptions");
    await userEvent.click(within(nav).getByText("More"));
    expect(within(nav).getByRole("link", { name: "Capture Health" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Dedup Review" })).toBeInTheDocument();
  });
  test("renders the logo mark beside both wordmarks", () => {
    const { container } = render(<MemoryRouter><AppShell><div /></AppShell></MemoryRouter>);
    for (const region of ["aside", "header"]) {
      expect(container.querySelector(`${region} svg[viewBox="0 0 64 64"]`)).toBeInTheDocument();
    }
    expect(screen.getAllByText("NayaSpend")).toHaveLength(2);
  });

  test("keeps the desktop sidebar pinned to the viewport height (slot) while the sidebar itself can expand over the page", () => {
    const { container } = render(
      <MemoryRouter>
        <AppShell><div /></AppShell>
      </MemoryRouter>
    );
    expect(container.querySelector(".app-sidebar-slot")).toHaveClass("md:sticky", "md:top-0", "md:h-screen");
    expect(container.querySelector(".app-sidebar-slot > aside.app-sidebar")).toBeInTheDocument();
  });

  test("renders its children at a non-root route", () => {
    render(
      <MemoryRouter initialEntries={["/transactions"]}>
        <AppShell>
          <div>transactions content</div>
        </AppShell>
      </MemoryRouter>
    );
    expect(screen.getByText("transactions content")).toBeInTheDocument();
  });

  test("renders nav links for the primary pages", () => {
    render(
      <MemoryRouter>
        <AppShell>
          <div />
        </AppShell>
      </MemoryRouter>
    );
    // Both a desktop sidebar and a mobile app-name bar/bottom-tab-bar nav
    // are always rendered (CSS-hidden per breakpoint, not conditionally
    // mounted), so each label appears twice.
    for (const label of ["Dashboard", "Transactions", "Dedup Review", "Budgets", "Bills", "Capture Health"]) {
      expect(screen.getAllByRole("link", { name: label }).length).toBeGreaterThan(0);
    }
  });

  test("renders its children inside the shell", () => {
    render(
      <MemoryRouter>
        <AppShell>
          <div>page content</div>
        </AppShell>
      </MemoryRouter>
    );
    expect(screen.getByText("page content")).toBeInTheDocument();
  });

  test("[Phase 8 Task 12] renders a sign-out action", () => {
    render(
      <MemoryRouter>
        <AppShell>
          <div />
        </AppShell>
      </MemoryRouter>
    );
    expect(screen.getAllByRole("button", { name: /sign out/i }).length).toBeGreaterThan(0);
  });
});
