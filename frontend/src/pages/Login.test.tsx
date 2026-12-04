import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { render as baseRender, screen, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { Login, loginErrorKind } from "./Login";

const render = (ui: ReactElement, url = "/login") => baseRender(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>);

// jsdom has no 2D canvas; the liquid background simply stays blank under test.
HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;

vi.mock("motion/react", async (importOriginal) => ({
  ...await importOriginal<typeof import("motion/react")>(),
  useReducedMotion: () => true,
}));

describe("Login", () => {
  test("one card: headline, one Google button for new and returning people", () => {
    render(<Login />);
    expect(screen.getByRole("heading", { level: 1, name: "Let us find out where it all went." })).toBeVisible();
    expect(screen.getByText(/One button, whether you are new or just back/)).toBeVisible();
    const cta = screen.getByRole("link", { name: "Continue with Google" });
    expect(cta).toHaveAttribute("href", "/api/auth/google/login");
  });

  test("lists the three short steps in order", () => {
    render(<Login />);
    const steps = within(screen.getByRole("list", { name: "What happens next" })).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([
      "Sign in with GoogleThat is all we ask today.",
      "Gmail, laterRead-only access.",
      "See your monthSorted, finally.",
    ]);
  });

  test("the logo links home to the landing page", () => {
    const { container } = render(<Login />);
    expect(screen.getByRole("link", { name: "NayaSpend home" })).toHaveAttribute("href", "/welcome");
    expect(container.querySelector('svg[viewBox="0 0 64 64"]')).toBeInTheDocument();
  });

  test("the Google button is the first tab stop after the logo", async () => {
    const user = userEvent.setup();
    render(<Login />);
    await user.tab();
    expect(screen.getByRole("link", { name: "NayaSpend home" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveFocus();
  });

  test("paints the fluted-glass liquid as a decorative, non-interactive canvas", () => {
    render(<Login />);
    const liquid = screen.getByTestId("login-liquid");
    expect(liquid.tagName).toBe("CANVAS");
    expect(liquid).toHaveAttribute("aria-hidden", "true");
    expect(liquid).toHaveClass("login-liquid");
  });

  test("no alert without an error code", () => {
    render(<Login />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test.each([
    ["access_denied", "No worries, you said no."],
    ["session_expired", "You were signed out."],
    ["google_unavailable", "Google is having a moment."],
    ["client_misconfigured", "That one is on us."],
    ["something_new", "That did not go through."],
  ])("error %s shows a kind message above the button", (code, title) => {
    render(<Login />, `/login?error=${code}`);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByRole("heading", { name: title })).toBeVisible();
    expect(screen.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  });

  test("maps codes to kinds, unknown codes to generic", () => {
    expect(loginErrorKind(null)).toBeNull();
    expect(loginErrorKind("token_revoked")).toBe("session");
    expect(loginErrorKind("network_timeout")).toBe("wait");
    expect(loginErrorKind("invalid_state")).toBe("generic");
  });
});
