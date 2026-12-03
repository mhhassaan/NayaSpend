import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useReducedMotion } from "motion/react";
import { SpecularButton } from "./SpecularButton";

vi.mock("motion/react", () => ({ useReducedMotion: vi.fn(() => false) }));

beforeEach(() => {
  vi.mocked(useReducedMotion).mockReturnValue(false);
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("renders a link when given an href and a button otherwise, with the chosen variant", () => {
  render(<><SpecularButton href="/login">Go</SpecularButton><SpecularButton variant="quiet" size="lg" onClick={() => {}}>Act</SpecularButton></>);
  const link = screen.getByRole("link", { name: "Go" });
  expect(link).toHaveAttribute("href", "/login");
  expect(link).toHaveAttribute("data-spec", "orange");
  const button = screen.getByRole("button", { name: "Act" });
  expect(button).toHaveAttribute("type", "button");
  expect(button).toHaveAttribute("data-spec", "quiet");
  expect(button).toHaveClass("lg");
});

test("one shared document listener serves every button and is removed with the last one", () => {
  const add = vi.spyOn(document, "addEventListener"), remove = vi.spyOn(document, "removeEventListener");
  const { unmount } = render(<><SpecularButton href="#a">A</SpecularButton><SpecularButton href="#b">B</SpecularButton></>);
  expect(add.mock.calls.filter(c => c[0] === "pointermove")).toHaveLength(1);
  unmount();
  expect(remove.mock.calls.filter(c => c[0] === "pointermove")).toHaveLength(1);
});

test("a finger press writes the light position on the button only", () => {
  render(<SpecularButton href="#a">A</SpecularButton>);
  const el = screen.getByRole("link");
  expect(el.style.getPropertyValue("--sa")).not.toBe("");
  fireEvent.pointerDown(el, { pointerType: "touch", clientX: 5, clientY: 5 });
  expect(el.style.getPropertyValue("--si")).not.toBe("");
});

test("reduced motion is static: no listeners, no custom properties", () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  const add = vi.spyOn(document, "addEventListener");
  render(<SpecularButton href="#a">A</SpecularButton>);
  expect(add.mock.calls.filter(c => c[0] === "pointermove")).toHaveLength(0);
  expect(screen.getByRole("link").getAttribute("style")).toBeNull();
});
