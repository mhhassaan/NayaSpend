import { render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, test } from "vitest";
import { routes } from "../App";

function renderPage() {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ["/privacy"] })} />);
}

test("renders Privacy Policy and every major section", () => {
  renderPage();
  expect(screen.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeInTheDocument();
  for (const name of ["Your spending story stays yours", "Signing in", "What connecting Gmail allows", "The other data you bring", "Merchant logos", "Why this information is needed", "Who helps run it", "How your information is kept", "No selling. No ads.", "Disconnect, export or delete", "A note about children", "When this policy changes", "Questions are welcome"]) {
    expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
  }
});

test("every table of contents link resolves to a section", () => {
  renderPage();
  const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
  expect(links).toHaveLength(13);
  for (const link of links) {
    const href = link.getAttribute("href")!;
    expect(href).toMatch(/^#/);
    expect(document.getElementById(href.slice(1))?.tagName).toBe("SECTION");
  }
});

test("offers a route cross-link to Terms of Service", () => {
  renderPage();
  expect(screen.getByRole("link", { name: "Read the Terms of Service" })).toHaveAttribute("href", "/terms");
});

test("names every service that processes data and the NayaPay-only Gmail search", () => {
  renderPage();
  for (const name of ["Google", "Cloudflare", "Resend", "DeepSeek"]) expect(screen.getByText(name, { selector: "b" })).toBeInTheDocument();
  expect(screen.getByText(/only searches for messages sent from nayapay.com/)).toBeInTheDocument();
  expect(screen.getByText("03 December 2026")).toHaveAttribute("datetime", "2026-12-03");
});
