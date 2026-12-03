import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Setup } from "./Setup";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { setSessionUser } from "../lib/session";
import { GMAIL_DECLINED_MESSAGE } from "../api/errors";
import type { OnboardingState } from "../components/onboarding/model";

const FRESH: OnboardingState = { step: "welcome", dismissed: false, hintsSeen: [], tipsOff: false, completedAt: null };

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname}{loc.search}</output>;
}

function setup(at = "/setup", state: OnboardingState | "fail" = FRESH) {
  const patches: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/onboarding" && init?.method === "PATCH") { patches.push(JSON.parse(String(init.body))); return jsonResponse({ ...(state === "fail" ? FRESH : state), ...JSON.parse(String(init.body)) }); }
    if (url.pathname === "/api/onboarding") return state === "fail" ? jsonResponse({}, 500) : jsonResponse(state);
    return jsonResponse({});
  }));
  renderWithProviders(
    <>
      <Where />
      <Routes>
        <Route path="/setup" element={<Setup />} />
        <Route path="*" element={<p>ELSEWHERE</p>} />
      </Routes>
    </>,
    { initialEntries: [at] },
  );
  return { patches };
}

let assigned = "";
beforeEach(() => {
  act(() => setSessionUser({ id: 1, email: "s@example.com", displayName: "Sana Khan" }));
  assigned = "";
  // jsdom cannot navigate away; record where the hand-off to Google would go.
  vi.stubGlobal("location", { ...window.location, set href(v: string) { assigned = v; }, get href() { return assigned || "http://localhost/setup"; } });
});
afterEach(() => { act(() => setSessionUser(null)); vi.unstubAllGlobals(); });

describe("setup: welcome, then the trust panel, then Google", () => {
  test("welcome says hello by name, with a one-liner, and two ways on", async () => {
    setup();
    expect(await screen.findByRole("heading", { level: 1, name: "Hi Sana. Let's sort your month." })).toBeInTheDocument();
    expect(screen.getByText("Two minutes, tops. Most of that is us reading, not you typing.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Let's go" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I'll look around first" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Setup progress" })).toHaveStyle("--k: 0");
  });

  test("Let's go shows what Google will ask before Google does, and saves the step", async () => {
    const s = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Let's go" }));
    expect(screen.getByRole("heading", { level: 1, name: "Let NayaSpend read your NayaPay emails." })).toBeInTheDocument();
    expect(screen.getByText("Before Google asks, here's exactly what you're agreeing to.")).toBeInTheDocument();
    for (const promise of ["Read-only", "NayaPay emails only", "Yours to end"]) expect(screen.getByText(promise)).toBeInTheDocument();
    expect(screen.getByText("What will Google show me?")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Setup progress" })).toHaveStyle("--k: 0.5");
    await waitFor(() => expect(s.patches).toContainEqual({ step: "trust" }));
    // Nothing has left the page yet: the hand-off is the button.
    expect(assigned).toBe("");
  });

  test("Continue to Google hands off to the Gmail connect endpoint, and only then", async () => {
    setup("/setup?step=trust");
    await userEvent.click(await screen.findByRole("button", { name: "Continue to Google" }));
    expect(assigned).toMatch(/\/auth\/gmail\/connect$/);
  });

  test("No Gmail? Other ways in: a statement, typed by hand, or just looking, and back to Gmail", async () => {
    setup("/setup?step=trust");
    await userEvent.click(await screen.findByRole("button", { name: "No Gmail? Other ways in" }));
    expect(screen.getByRole("heading", { level: 1, name: "No Gmail, no problem." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Upload a statement/ })).toHaveAttribute("href", "/statement-upload");
    expect(screen.getByRole("link", { name: /Log purchases by hand/ })).toHaveAttribute("href", "/log-transaction");
    await userEvent.click(screen.getByRole("button", { name: "Back to Gmail" }));
    expect(screen.getByRole("button", { name: "Continue to Google" })).toBeInTheDocument();
  });

  test("I'll look around first leaves setup for the dashboard and saves that", async () => {
    const s = setup();
    await userEvent.click(await screen.findByRole("button", { name: "I'll look around first" }));
    expect(await screen.findByText("ELSEWHERE")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
    expect(s.patches).toContainEqual({ step: "app" });
  });
});

describe("setup: Gmail declined on Google's screen (?gmail=declined)", () => {
  test("says it kindly, in Gmail's words, and never mentions signing in", async () => {
    setup("/setup?gmail=declined");
    expect(await screen.findByRole("heading", { level: 1, name: GMAIL_DECLINED_MESSAGE.replace(" Connect Gmail again whenever you like.", "") })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("No problem — NayaSpend can't read anything until you say yes.");
    expect(document.body).not.toHaveTextContent(/Sign in with Google/);
  });

  test("offers the three ways forward: try again, upload a statement, log by hand", async () => {
    setup("/setup?gmail=declined");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("button", { name: /Try connecting again/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Upload a statement/ })).toHaveAttribute("href", "/statement-upload");
    expect(screen.getByRole("link", { name: /Log purchases by hand/ })).toHaveAttribute("href", "/log-transaction");
  });

  test("Try connecting again goes back through the trust panel, not straight to Google", async () => {
    setup("/setup?gmail=declined");
    await userEvent.click(await screen.findByRole("button", { name: /Try connecting again/ }));
    expect(screen.getByRole("heading", { level: 1, name: "Let NayaSpend read your NayaPay emails." })).toBeInTheDocument();
    expect(assigned).toBe("");
  });
});

describe("setup: resuming", () => {
  test("a saved trust step resumes at the trust panel", async () => {
    setup("/setup", { ...FRESH, step: "trust" });
    expect(await screen.findByRole("heading", { level: 1, name: "Let NayaSpend read your NayaPay emails." })).toBeInTheDocument();
  });

  test.each(["reading", "app"] as const)("a saved %s step has nothing to show here: on to the dashboard", async (step) => {
    setup("/setup", { ...FRESH, step });
    expect(await screen.findByText("ELSEWHERE")).toBeInTheDocument();
  });

  test("if the saved state cannot be read, the welcome still works", async () => {
    setup("/setup", "fail");
    expect(await screen.findByRole("heading", { level: 1, name: "Hi Sana. Let's sort your month." })).toBeInTheDocument();
  });

  test("the checklist's Connect step (?step=trust) opens the trust panel even once setup has moved on", async () => {
    setup("/setup?step=trust", { ...FRESH, step: "app" });
    expect(await screen.findByRole("heading", { level: 1, name: "Let NayaSpend read your NayaPay emails." })).toBeInTheDocument();
  });

  test("uses real art only: the runner on the track, the lock on the trust step, no piggy", async () => {
    setup("/setup?step=trust");
    await screen.findByRole("heading", { level: 1 });
    const sources = [...document.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? "");
    expect(sources.some((src) => /mascot-runner/.test(src))).toBe(true);
    expect(sources.some((src) => /privacy-lock/.test(src))).toBe(true);
    expect(sources.some((src) => /piggy/.test(src))).toBe(false);
    expect(within(document.body).queryByText(/piggy/i)).toBeNull();
  });
});
