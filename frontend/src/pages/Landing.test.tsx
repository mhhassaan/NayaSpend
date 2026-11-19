import { render, screen, cleanup, fireEvent, act, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useReducedMotion } from "motion/react";
import { Landing } from "./Landing";

const lenis = vi.hoisted(() => ({ scrollTo: vi.fn() }));
// every observer the page creates, so a test can decide when something "scrolls into view"
const observers = vi.hoisted(() => [] as { callback: (entries: unknown[]) => void; target?: Element }[]);

vi.mock("motion/react", () => ({ useReducedMotion: vi.fn(() => false) }));
vi.mock("lenis", () => ({ default: class { raf() {} destroy() {} scrollTo = lenis.scrollTo } }));

const intoView = (match: (el: Element) => boolean) => act(() => {
  observers.filter(o => o.target && match(o.target)).forEach(o => o.callback([{ isIntersecting: true, target: o.target }]));
});

beforeEach(() => {
  observers.length = 0;
  lenis.scrollTo.mockClear();
  vi.useFakeTimers();
  vi.mocked(useReducedMotion).mockReturnValue(false);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("IntersectionObserver", class {
    entry: { callback: (entries: unknown[]) => void; target?: Element };
    constructor(callback: (entries: unknown[]) => void) { this.entry = { callback }; observers.push(this.entry); }
    observe(target: Element) { this.entry.target = target; }
    unobserve() {} disconnect() {}
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

test("renders the story with one h1, working links and every section", () => {
  const { container } = render(<Landing />);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Spending happens\.\s*Clarity follows\./);
  expect(screen.getByRole("link", { name: "See how" })).toHaveAttribute("href", "#problem");
  for (const link of screen.getAllByRole("link", { name: "Sign in with Google" })) expect(link).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
  expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  expect(screen.getByText(/Not affiliated with NayaPay/)).toBeInTheDocument();
  expect(container.querySelectorAll(".pain")).toHaveLength(5);
  expect(container.querySelectorAll(".row9")).toHaveLength(6);
  expect(container.querySelectorAll(".tile")).toHaveLength(10);
  expect(container.querySelectorAll(".step")).toHaveLength(3);
  expect(screen.getAllByRole("tab")).toHaveLength(8);
  expect(container.textContent).not.toContain("PKR");
});

test("the page takes its theme from the time of day", () => {
  vi.setSystemTime(new Date(2026, 10, 19, 9, 0));
  const { container, unmount } = render(<Landing />);
  expect(container.querySelector(".landing")).toHaveAttribute("data-theme", "dawn");
  unmount();
  vi.setSystemTime(new Date(2026, 10, 19, 20, 0));
  expect(render(<Landing />).container.querySelector(".landing")).toHaveAttribute("data-theme", "sunset");
});

test("the FAQ is a fixed list: choosing a question moves the selection and the answer, and arrows wrap", () => {
  render(<Landing />);
  const tabs = screen.getAllByRole("tab");
  expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  fireEvent.click(tabs[3]);
  expect(tabs[3]).toHaveAttribute("aria-selected", "true");
  expect(tabs[0]).toHaveAttribute("aria-selected", "false");
  expect(document.getElementById("faq-panel-3")).toHaveClass("on");
  expect(document.getElementById("faq-panel-0")).not.toHaveClass("on");
  fireEvent.keyDown(tabs[3], { key: "ArrowUp" });
  expect(tabs[2]).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tabs[0], { key: "ArrowUp" });
  expect(tabs[7]).toHaveAttribute("aria-selected", "true");
});

test("bento tiles open one at a time, and the tallest tile has no expander", () => {
  const { container } = render(<Landing />);
  const tiles = [...container.querySelectorAll<HTMLElement>(".tile")];
  expect(within(tiles[0]).queryByRole("button")).toBeNull();
  const open = (i: number) => fireEvent.click(within(tiles[i]).getByRole("button", { name: /Explore the details/ }));
  open(1);
  expect(tiles[1]).toHaveAttribute("data-open", "true");
  open(2);
  expect(tiles[1]).toHaveAttribute("data-open", "false");
  expect(tiles[2]).toHaveAttribute("data-open", "true");
  open(2);
  expect(tiles[2]).toHaveAttribute("data-open", "false");
});

test("the whole bento grid arrives together when it scrolls into view", () => {
  const { container } = render(<Landing />);
  const tiles = [...container.querySelectorAll(".tile")];
  expect(tiles.some(t => t.classList.contains("in"))).toBe(false);
  intoView(el => el.classList.contains("bento"));
  expect(tiles.every(t => t.classList.contains("in") && t.classList.contains("seen"))).toBe(true);
});

test("worries reveal on tap and on their own, one after another, once the section is in view", () => {
  const { container } = render(<Landing />);
  const worries = [...container.querySelectorAll<HTMLElement>(".pain")];
  fireEvent.click(worries[0]);
  expect(worries[0]).toHaveAttribute("aria-pressed", "true");
  act(() => vi.advanceTimersByTime(300));
  expect(worries[0]).toHaveTextContent("Right there, by category");
  fireEvent.click(worries[0]);
  expect(worries[0]).toHaveAttribute("aria-pressed", "false");

  intoView(el => el.classList.contains("pains"));
  act(() => vi.advanceTimersByTime(2400));
  expect(worries.filter(w => w.getAttribute("aria-pressed") === "true")).toHaveLength(1);
  act(() => vi.advanceTimersByTime(480 * 4));
  expect(worries.every(w => w.getAttribute("aria-pressed") === "true")).toBe(true);
});

test("a payment on the phone arrives as the newest dashboard row, and the observer stops with the page", () => {
  const { container, unmount } = render(<Landing />);
  const names = () => [...container.querySelectorAll(".dlist .dr b")].map(b => b.textContent);
  expect(names()).toEqual(["Phone plan", "Gym membership", "Broadband", "Music"]);
  intoView(el => el.classList.contains("hdA"));
  act(() => vi.advanceTimersByTime(1500));
  expect(container.querySelector(".pamt")).toHaveTextContent("Rs 850");
  act(() => vi.advanceTimersByTime(1100));
  expect(names()[0]).toBe("Coffee and lunch");
  expect(container.querySelectorAll(".dlist .dr")).toHaveLength(5);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("reduced motion shows the settled page: no smooth scroll, no feed, footer fully grown", () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  const { container } = render(<Landing />);
  expect(container.querySelector(".landing")).toHaveAttribute("data-reduced-motion", "true");
  expect(container.querySelector(".finc")).toHaveStyle("--p: 1");
  intoView(el => el.classList.contains("hdA"));
  act(() => vi.advanceTimersByTime(10000));
  expect([...container.querySelectorAll(".dlist .dr b")].map(b => b.textContent)).toEqual(["Phone plan", "Gym membership", "Broadband", "Music"]);
  expect(lenis.scrollTo).not.toHaveBeenCalled();
});

test("the footer card is full width at p=1 and the scrollbar glides on click but jumps on keys", () => {
  const { container } = render(<Landing />);
  expect(container.querySelector(".finc")).toHaveStyle("--p: 1.000");
  const bar = screen.getByRole("scrollbar", { name: "Page scroll position" });
  fireEvent.pointerDown(bar, { clientY: 120, pointerId: 1 });
  expect(lenis.scrollTo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 1.15 }));
  lenis.scrollTo.mockClear();
  fireEvent.keyDown(bar, { key: "Home" });
  expect(lenis.scrollTo).toHaveBeenCalledWith(0, { immediate: true });
});

test("remains readable without observers", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("ResizeObserver", undefined);
  render(<Landing />);
  expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
});
