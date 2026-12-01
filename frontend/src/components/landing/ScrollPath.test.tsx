import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ScrollPath } from "./ScrollPath";

const lenis = { scrollTo: vi.fn() };
const ref = { current: lenis as never };

beforeEach(() => {
  lenis.scrollTo.mockClear();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("renders an accessible horizontal scrollbar with the runner's two frames and no piggy", () => {
  const { container } = render(<ScrollPath reduce lenis={ref} />);
  const path = screen.getByRole("scrollbar", { name: "Page progress" });
  expect(path).toHaveAttribute("aria-orientation", "horizontal");
  expect(path).toHaveAttribute("aria-valuemin", "0");
  expect(path).toHaveAttribute("aria-valuemax", "100");
  expect(path).toHaveAttribute("aria-valuenow");
  expect(path).toHaveAttribute("tabindex", "0");
  expect(path.querySelectorAll(".np-flip img")).toHaveLength(2);
  expect(container.querySelectorAll(".np-ticks i")).toHaveLength(7);
  expect(container.innerHTML).not.toMatch(/piggy/);
});

test("keys jump at once and a tap glides, through Lenis when it is present", () => {
  render(<ScrollPath reduce={false} lenis={ref} />);
  const path = screen.getByRole("scrollbar");
  fireEvent.keyDown(path, { key: "Home" });
  expect(lenis.scrollTo).toHaveBeenLastCalledWith(0, { immediate: true });
  fireEvent.keyDown(path, { key: "End" });
  expect(lenis.scrollTo).toHaveBeenLastCalledWith(expect.any(Number), { immediate: true });
  lenis.scrollTo.mockClear();
  fireEvent.keyDown(path, { key: "a" });
  expect(lenis.scrollTo).not.toHaveBeenCalled();
  fireEvent.pointerDown(path, { clientX: 100, pointerId: 1 });
  fireEvent.pointerUp(path, { clientX: 100, pointerId: 1 });
  expect(lenis.scrollTo).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ duration: expect.any(Number) }));
});

test("reduced motion: a tap jumps instantly and the lane is marked still", () => {
  render(<ScrollPath reduce lenis={ref} />);
  const path = screen.getByRole("scrollbar");
  expect(path).toHaveAttribute("data-rm");
  fireEvent.pointerDown(path, { clientX: 100, pointerId: 1 });
  fireEvent.pointerUp(path, { clientX: 100, pointerId: 1 });
  expect(lenis.scrollTo).toHaveBeenCalledWith(expect.any(Number), { immediate: true });
});
