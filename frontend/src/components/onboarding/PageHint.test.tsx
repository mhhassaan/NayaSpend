import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { PageHint } from "./PageHint";
import { HINTS, type OnboardingState } from "./model";
import { renderWithProviders, jsonResponse } from "../../../test/helpers";

const NEW: OnboardingState = { step: "app", dismissed: false, hintsSeen: [], tipsOff: false, completedAt: null };

function setup(state: OnboardingState, hint: Parameters<typeof PageHint>[0] = { page: "budgets" }) {
  const patches: Record<string, unknown>[] = [];
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("prefers-reduced-motion"), media: query, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/onboarding" && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push(body);
      return jsonResponse({ ...state, ...body, hintsSeen: [...state.hintsSeen, ...(body.hintsSeen ?? [])] });
    }
    return jsonResponse(state);
  }));
  renderWithProviders(<PageHint {...hint} />);
  return { patches };
}
afterEach(() => vi.unstubAllGlobals());

describe("page hint", () => {
  test("shows one quiet tip, not a modal, in the app's voice", async () => {
    setup(NEW);
    const tip = await screen.findByRole("note", { name: "Tip" });
    expect(tip).toHaveTextContent(HINTS.budgets.title);
    expect(tip).toHaveTextContent("Nothing is ever blocked, we're not your bank.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("Got it retires this page's tip for good: saved once, and it does not come back", async () => {
    const s = setup(NEW);
    await userEvent.click(await screen.findByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument());
    expect(s.patches).toEqual([{ hintsSeen: ["budgets"] }]);
  });

  test("a page whose tip was already taken (on any device) shows nothing", async () => {
    setup({ ...NEW, hintsSeen: ["budgets"] });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
  });

  test("Skip tips turns them all off", async () => {
    const s = setup(NEW);
    await userEvent.click(await screen.findByRole("button", { name: "Skip tips" }));
    await waitFor(() => expect(s.patches).toEqual([{ tipsOff: true, hintsSeen: ["budgets"] }]));
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
  });

  test.each([
    ["an existing user (tips off)", { ...NEW, tipsOff: true, completedAt: "2026-01-01T00:00:00.000Z" }],
    ["someone still on the welcome screens", { ...NEW, step: "trust" as const }],
  ])("never shows for %s", async (_label, state) => {
    setup(state);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
  });

  test("waits while the page has nothing to talk about yet (when=false)", async () => {
    setup(NEW, { page: "bills", when: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
  });

  test("every page has one short tip, and none of them is a joke inside a warning", () => {
    expect(Object.keys(HINTS).sort()).toEqual(["bills", "budgets", "dashboard", "subscriptions", "transactions"]);
    for (const h of Object.values(HINTS)) { expect(h.title.length).toBeLessThan(45); expect(h.body.length).toBeLessThan(140); expect(h.title + h.body).not.toMatch(/!/); }
  });
});
