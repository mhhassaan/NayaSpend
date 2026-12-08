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
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your monthly NayaPay spending, sorted for you.");
  expect(screen.getByRole("link", { name: "See how it works" })).toHaveAttribute("href", "#problem");
  for (const link of screen.getAllByRole("link", { name: "Sign in with Google" })) expect(link).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
  expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  expect(screen.getByRole("link", { name: /^GitHub/ })).toHaveAttribute("href", "https://github.com/mhhassaan/NayaSpend");
  expect(screen.getByRole("link", { name: /^Contact/ })).toHaveAttribute("href", "https://github.com/mhhassaan/NayaSpend/issues");
  expect(screen.getAllByText(/Not affiliated with NayaPay/).length).toBeGreaterThan(0);
  expect(container.querySelectorAll(".pain")).toHaveLength(5);
  expect(container.querySelectorAll(".tour-card")).toHaveLength(6);
  expect(container.querySelectorAll(".kf-tile")).toHaveLength(4);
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

test("worry cards do not reveal on click: they resist with a shake and question marks", () => {
  const { container } = render(<Landing />);
  const worries = [...container.querySelectorAll<HTMLElement>(".pain")];
  expect(worries[0]).not.toHaveAttribute("aria-pressed");
  expect(worries[0]).toHaveAccessibleName(/How much went to food\? Answer hidden/);
  fireEvent.click(worries[0]);
  act(() => vi.advanceTimersByTime(300));
  expect(worries[0]).toHaveTextContent("Can’t remember");
  expect(worries[0]).not.toHaveTextContent("Right there, by category");
  expect(worries[0]).toHaveClass("resist");
  const marks = worries[0].querySelectorAll(".qm");
  expect(marks.length).toBeGreaterThanOrEqual(3);
  expect(marks.length).toBeLessThanOrEqual(5);
  expect(marks[0]).toHaveAttribute("aria-hidden", "true");
  for (let i = 0; i < 6; i++) fireEvent.click(worries[0]);
  expect(worries[0].querySelectorAll(".qm").length).toBeLessThanOrEqual(5);
  act(() => vi.advanceTimersByTime(1500));
  expect(worries[0].querySelectorAll(".qm")).toHaveLength(0);
  // nothing reveals by itself either
  intoView(el => el.classList.contains("pains"));
  act(() => vi.advanceTimersByTime(6000));
  expect(worries.some(w => w.classList.contains("peek"))).toBe(false);
});

test("hovering a worry card swaps its label to the answer and leaving restores it", () => {
  const { container } = render(<Landing />);
  const card = container.querySelectorAll<HTMLElement>(".pain")[1];
  expect(card).toHaveTextContent("Somewhere in the inbox");
  fireEvent.pointerEnter(card, { clientX: 20, clientY: 20 });
  act(() => vi.advanceTimersByTime(300));
  expect(card).toHaveClass("peek");
  expect(card).toHaveTextContent("Every bill, totalled");
  fireEvent.pointerLeave(card);
  act(() => vi.advanceTimersByTime(300));
  expect(card).not.toHaveClass("peek");
  expect(card).toHaveTextContent("Somewhere in the inbox");
});

test("the tour is six cards under 'Your month, done for you.' with a next button", () => {
  const { container } = render(<Landing />);
  expect(screen.getByRole("heading", { level: 2, name: "Your month, done for you." })).toBeInTheDocument();
  expect(container.querySelectorAll(".tour-card")).toHaveLength(6);
  expect(container.querySelector("section#experience")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next card" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Previous card" })).toHaveAttribute("aria-disabled", "true");
});

test("with reduced motion the tour is a plain scrolling row, not pinned", () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  const { container } = render(<Landing />);
  const tour = container.querySelector("#experience")!;
  expect(tour).not.toHaveClass("pinned");
  expect(container.querySelectorAll(".tour-card")).toHaveLength(6);
});

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const ledger = (container: HTMLElement) => [...container.querySelectorAll(".hx-ll[role=list] .hx-lrow b")].map(b => b.textContent);
const sentence = (container: HTMLElement) => container.querySelector(".hx-gs");

test("the hero has one headline and a primary Sign in with Google link to /login", () => {
  const { container } = render(<Landing />);
  const hero = container.querySelector<HTMLElement>("#hero")!;
  expect(within(hero).getByRole("heading", { level: 1 })).toHaveTextContent("Your monthly NayaPay spending, sorted for you.");
  expect(within(hero).getByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", "/login");
  expect(hero).toHaveAttribute("aria-labelledby", "hero-title");
  expect(sentence(container)).toHaveTextContent("So far this month you have Rs 9,650 left for food, and broadband is due in 3 days.");
});

test("a Try-a-payment chip sends a notification, lands a row and rolls the sentence amount", async () => {
  const { container } = render(<Landing />);
  expect(ledger(container)).toEqual(["Music", "Gym membership", "Grocery store", "Coffee shop"]);
  fireEvent.click(screen.getByRole("button", { name: /^Coffee/ }));
  await advance(260);
  expect(container.querySelector(".hx-toast")).toHaveAttribute("data-up", "true");
  expect(container.querySelector(".hx-toast")).toHaveTextContent("Payment sent");
  await advance(500);
  expect(ledger(container).slice(0, 2)).toEqual(["Coffee shop", "Music"]);
  expect(container.querySelectorAll(".hx-ll[role=list] .hx-lrow")).toHaveLength(5);
  await advance(1500);
  expect(sentence(container)).toHaveTextContent("Rs 8,800 left for food");
  expect(container.querySelector(".hx-toast")).toHaveAttribute("data-up", "false");
});

test("money in updates Received, and Reset appears after three tries and puts the sample data back", async () => {
  const { container } = render(<Landing />);
  const reset = screen.getByRole("button", { name: "Reset" });
  expect(reset).not.toHaveClass("on");
  fireEvent.click(screen.getByRole("button", { name: /^Money received/ }));
  await advance(2200);
  expect(container.querySelector(".hx-today small")).toHaveTextContent("Received Rs 14,000");
  fireEvent.click(screen.getByRole("button", { name: /^Ride/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Netflix/ }));
  await advance(4000);
  expect(reset).toHaveClass("on");
  expect(ledger(container).slice(0, 2)).toEqual(["Netflix", "Ride"]);
  fireEvent.click(reset);
  await advance(800);
  expect(ledger(container)).toEqual(["Music", "Gym membership", "Grocery store", "Coffee shop"]);
  expect(sentence(container)).toHaveTextContent("Rs 9,650 left for food");
  expect(container.querySelector(".hx-today small")).toHaveTextContent("Received Rs 9,000");
  expect(reset).not.toHaveClass("on");
});

test("the month buttons switch the sentence and the ledger one after the other", async () => {
  const { container } = render(<Landing />);
  const oct = screen.getByRole("button", { name: "October" });
  fireEvent.click(oct);
  expect(oct).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "November, so far" })).toHaveAttribute("aria-pressed", "false");
  await advance(500);
  expect(sentence(container)).toHaveTextContent("In October you ended with Rs 4,800 left for food, and broadband was paid on the 21st.");
  expect(ledger(container)).toEqual(["Money received", "Gym membership", "Coffee shop", "Music"]);
  expect(container.querySelectorAll(".hx-ll")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "September" }));
  await advance(500);
  expect(sentence(container)).toHaveTextContent("In September you ended with Rs 2,650 left for food");
  expect(container.querySelector(".hx-today small")).toHaveTextContent("Received Rs 24,000");
  fireEvent.click(screen.getByRole("button", { name: "November, so far" }));
  await advance(500);
  expect(sentence(container)).toHaveTextContent("So far this month you have Rs 9,650 left for food");
});

test("a sentence part and its card light up together on focus and hover", () => {
  const { container } = render(<Landing />);
  const food = container.querySelector<HTMLElement>('mark[data-link="food"]')!;
  const card = container.querySelector('.hx-pc[data-k="food"]')!;
  fireEvent.focus(food);
  expect(food).toHaveClass("hl");
  expect(card).toHaveClass("hl");
  fireEvent.blur(food);
  expect(card).not.toHaveClass("hl");
  const over = new Event("pointerover", { bubbles: true });
  Object.defineProperty(over, "pointerType", { value: "mouse" }); // jsdom has no PointerEvent
  act(() => { card.dispatchEvent(over); });
  expect(food).toHaveClass("hl");
});

test("the hero plays by itself while on screen, and stops for good at the first touch", async () => {
  const { container, unmount } = render(<Landing />);
  intoView(el => el.classList.contains("hx-frame"));
  await advance(1500 + 250 + 380 + 200);
  expect(ledger(container)[0]).toBe("Coffee shop");
  await advance(4200 + 1500);
  expect(ledger(container)[0]).toBe("Ride");
  fireEvent.pointerDown(container.querySelector(".hx-frame")!);
  await advance(30000);
  expect(ledger(container)[0]).toBe("Ride");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("the hero demo stops its timers when the page goes, even mid-notification", async () => {
  const { unmount } = render(<Landing />);
  fireEvent.click(screen.getByRole("button", { name: /^Groceries/ }));
  await advance(300);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("reduced motion shows the settled page: no smooth scroll, no autoplay, instant updates, footer fully grown", async () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  const { container } = render(<Landing />);
  expect(container.querySelector(".landing")).toHaveAttribute("data-reduced-motion", "true");
  expect(container.querySelector(".finc")).toHaveStyle("--p: 1");
  intoView(el => el.classList.contains("hx-frame"));
  await advance(10000);
  expect(ledger(container)).toEqual(["Music", "Gym membership", "Grocery store", "Coffee shop"]);
  fireEvent.click(screen.getByRole("button", { name: /^Coffee/ }));
  expect(ledger(container)[0]).toBe("Coffee shop");
  expect(sentence(container)).toHaveTextContent("Rs 8,800 left for food");
  expect(container.querySelector(".hx-toast")).toHaveAttribute("data-up", "false");
  fireEvent.click(screen.getByRole("button", { name: "October" }));
  expect(sentence(container)).toHaveTextContent("In October you ended with Rs 4,800 left for food");
  expect(container.querySelectorAll(".hx-ll")).toHaveLength(1);
  expect(lenis.scrollTo).not.toHaveBeenCalled();
});

test("heads-up: the slider shows the 80% email at 80% and the over email past 100%, and resets when left alone", () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  const { container } = render(<Landing />);
  const slider = screen.getByRole("slider", { name: /Spent so far on the Food plan/ });
  const mails = container.querySelector(".kf-mails")!;
  expect(mails).toHaveAttribute("data-s", "0");
  expect(slider).toHaveAttribute("aria-valuenow", "55");
  for (let i = 0; i < 3; i++) fireEvent.keyDown(slider, { key: "PageUp" });
  expect(slider).toHaveAttribute("aria-valuenow", "85");
  expect(mails).toHaveAttribute("data-s", "80");
  expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("80 percent alert email sent"));
  expect(screen.getByText("Food is at 80%").closest(".kf-mail")).toHaveAttribute("aria-hidden", "false");
  expect(screen.getByText("Food is over plan").closest(".kf-mail")).toHaveAttribute("aria-hidden", "true");
  fireEvent.keyDown(slider, { key: "End" });
  expect(mails).toHaveAttribute("data-s", "100");
  expect(screen.getByText(/Rs 4,000 over Rs 20,000/)).toBeInTheDocument();
  expect(slider).toHaveAttribute("data-s", "over");
  act(() => { vi.advanceTimersByTime(8000); });
  expect(slider).toHaveAttribute("aria-valuenow", "55");
  expect(mails).toHaveAttribute("data-s", "0");
});

test("capture: the switch turns capture off and back on, with the matching email", () => {
  const { container } = render(<Landing />);
  const sw = screen.getByRole("switch", { name: "Gmail connection" });
  const inbox = container.querySelector(".kf-inbox")!;
  expect(sw).toHaveAttribute("aria-checked", "true");
  fireEvent.click(sw);
  expect(sw).toHaveAttribute("aria-checked", "false");
  expect(inbox).toHaveAttribute("data-s", "off");
  expect(screen.getByText(/Capture stopped/).closest(".kf-em")).toHaveAttribute("aria-hidden", "false");
  fireEvent.click(sw);
  expect(sw).toHaveAttribute("aria-checked", "true");
  expect(inbox).toHaveAttribute("data-s", "back");
  expect(screen.getByText("Back on track").closest(".kf-em")).toHaveAttribute("aria-hidden", "false");
  fireEvent.click(sw);
  act(() => { vi.advanceTimersByTime(8000); });
  expect(sw).toHaveAttribute("aria-checked", "true");
  expect(inbox).toHaveAttribute("data-s", "on");
});

test("review card: Save stays off until a category is chosen, then saves", () => {
  render(<Landing />);
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("radio", { name: "In" }));
  expect(screen.getByText(/\+Rs 1,200/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Food" }));
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(screen.getByRole("button", { name: /Saved/ })).toBeInTheDocument();
  expect(screen.getByText("Saved to Food")).toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(8000); });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("radio", { name: "Out" })).toBeChecked();
});

test("renewals: I cancelled it shows not charged, Undo puts the trial back", () => {
  const { container } = render(<Landing />);
  const trial = container.querySelector(".kf-trial")!;
  expect(container.querySelectorAll(".kf-rn li")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "I cancelled it" }));
  expect(trial).toHaveAttribute("data-c", "1");
  expect(screen.getByText(/not charged/).closest(".kf-q")).toHaveAttribute("aria-hidden", "false");
  const undo = screen.getByRole("button", { name: "Undo" });
  expect(undo).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(undo);
  expect(trial).toHaveAttribute("data-c", "0");
  expect(screen.getByText(/Bills in 2 days/).closest(".kf-p")).toHaveAttribute("aria-hidden", "false");
  expect(screen.getByRole("button", { name: "I cancelled it" })).toHaveAttribute("aria-pressed", "false");
});

test("the footer card is full width at p=1 and the scroll path glides on a tap but jumps on keys", () => {
  const { container } = render(<Landing />);
  expect(container.querySelector(".finc")).toHaveStyle("--p: 1.000");
  const path = screen.getByRole("scrollbar", { name: "Page progress" });
  expect(path).toHaveAttribute("aria-orientation", "horizontal");
  fireEvent.pointerDown(path, { clientX: 120, pointerId: 1 });
  fireEvent.pointerUp(path, { clientX: 120, pointerId: 1 });
  expect(lenis.scrollTo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: expect.any(Number) }));
  lenis.scrollTo.mockClear();
  fireEvent.keyDown(path, { key: "Home" });
  expect(lenis.scrollTo).toHaveBeenCalledWith(0, { immediate: true });
  expect(container.querySelector(".nlane img[src*='piggy']")).toBeNull();
});

test("remains readable without observers", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("ResizeObserver", undefined);
  render(<Landing />);
  expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
});

test("the Gmail worry gets its own three cards, and the FAQ sits under Questions, answered", () => {
  render(<Landing />);
  const trust = screen.getByRole("region", { name: "Your inbox stays yours." });
  expect(within(trust).getAllByRole("listitem")).toHaveLength(3);
  expect(within(trust).getByRole("heading", { name: "Read-only Gmail." })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "Questions, answered." })).toBeInTheDocument();
});

test("each how-it-works card is just a step: an icon, a title and one line", () => {
  const { container } = render(<Landing />);
  const steps = container.querySelectorAll("#how .step");
  expect(steps).toHaveLength(3);
  expect([...steps].map(s => s.querySelector("h3")?.textContent)).toEqual(["Connect Gmail", "We read the emails", "Open your month"]);
  expect(container.querySelector("#how .mini")).toBeNull();
});

test("all four CTAs are specular buttons: orange sign-ins and a quiet link to #problem", () => {
  const { container } = render(<Landing />);
  const signIns = screen.getAllByRole("link", { name: "Sign in with Google" });
  expect(signIns).toHaveLength(2); // hero, closing band
  for (const link of signIns) { expect(link).toHaveClass("sbtn"); expect(link).toHaveAttribute("data-spec", "orange"); expect(link).toHaveAttribute("href", "/login"); }
  const start = screen.getByRole("link", { name: "Start free" });
  expect(container.querySelector(".hdr .sbtn")).toBe(start);
  expect(start).toHaveAttribute("data-spec", "orange");
  expect(start).toHaveAttribute("href", "/login");
  expect(container.querySelector(".fin-in .sbtn")).toHaveClass("lg");
  const quiet = screen.getByRole("link", { name: "See how it works" });
  expect(quiet).toHaveClass("sbtn");
  expect(quiet).toHaveAttribute("data-spec", "quiet");
});

test("the header: quiet section links and one Start free button, all pointing somewhere real", () => {
  render(<Landing />);
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  const links = within(nav).getAllByRole("link");
  expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
    ["The problem", "#problem"], ["Your month", "#experience"], ["The toolkit", "#toolkit"], ["Questions", "#faq"], ["Start free", "/login"],
  ]);
  for (const id of ["problem", "experience", "toolkit", "faq"]) expect(document.getElementById(id)).not.toBeNull();
});

test("someone already signed in sees Log in, which goes straight back into the app", async () => {
  vi.useRealTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: 1, email: "a@b.c", displayName: "A" }), { status: 200 })));
  render(<Landing />);
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  const button = await within(nav).findByRole("link", { name: "Log in" });
  expect(button).toHaveAttribute("href", "/");
  expect(within(nav).queryByRole("link", { name: "Start free" })).toBeNull();
});

test("the footer: tagline, wordmark, legal and project links, back to top, fine print, no repeated brand or trust line", () => {
  const { container } = render(<Landing />);
  const band = container.querySelector<HTMLElement>("#start")!;
  expect(within(band).getByRole("heading", { level: 2, name: "Make sense of your spending." })).toBeInTheDocument();
  expect(within(band).getByRole("img", { name: "NayaSpend" })).toBeInTheDocument();
  expect(band.querySelectorAll(".wordmark .wl")).toHaveLength(9);
  expect(band.querySelector(".wordmark")!.textContent).toBe("NayaSpend");
  const legal = within(band).getByRole("navigation", { name: "Legal" });
  const project = within(band).getByRole("navigation", { name: "Project" });
  // the links area carries links and back-to-top only: no brand lockup, no trust line, no arrow glyphs on links
  const bar = band.querySelector<HTMLElement>(".fbar")!;
  expect(bar.querySelector(".fb-brand, .fb-trust, .fb-name")).toBeNull();
  expect(within(bar).queryByText(/Read-only Gmail/)).toBeNull();
  expect(bar.textContent).not.toContain("NayaSpend");
  expect(legal.querySelectorAll("svg")).toHaveLength(0);
  expect(project.querySelectorAll("svg")).toHaveLength(0);
  expect(project.textContent).not.toMatch(/[↗→]/);
  const github = within(project).getByRole("link", { name: /GitHub/ });
  const contact = within(project).getByRole("link", { name: /Contact/ });
  for (const a of [github, contact]) {
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    expect(a).toHaveTextContent("(opens in a new tab)");
  }
  expect(within(band).getByText(/not affiliated with NayaPay/)).toBeInTheDocument();
  expect(within(band).getByText(/Amounts shown are illustrative/)).toBeInTheDocument();
  expect(within(band).getByText(`© ${new Date().getFullYear()} NayaSpend`)).toBeInTheDocument();
  expect(container.querySelector(".fin-wm")).toBeNull();
});

test("back to top glides through Lenis", () => {
  render(<Landing />);
  fireEvent.click(screen.getByRole("button", { name: "Back to top" }));
  expect(lenis.scrollTo).toHaveBeenCalledWith(0, expect.objectContaining({ duration: expect.any(Number) }));
});

test("the wordmark letters scatter when the band enters and assemble exactly at the page end", () => {
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 5000 });
  const { container } = render(<Landing />);
  const letters = [...container.querySelectorAll<HTMLElement>(".wordmark .wl")];
  act(() => { vi.advanceTimersByTime(50); });
  expect(letters.every(l => l.style.opacity !== "" && Number(l.style.opacity) < 1)).toBe(true);
  expect(letters.every(l => l.style.translate !== "" && l.style.rotate !== "")).toBe(true);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 5000 - window.innerHeight });
  fireEvent.scroll(window);
  act(() => { vi.advanceTimersByTime(50); });
  expect(letters.every(l => l.style.translate === "" && l.style.rotate === "" && l.style.scale === "" && l.style.opacity === "" && l.style.filter === "")).toBe(true);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  Reflect.deleteProperty(document.documentElement, "scrollHeight");
});

test("with reduced motion the wordmark stays assembled and static", () => {
  vi.mocked(useReducedMotion).mockReturnValue(true);
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 5000 });
  const { container } = render(<Landing />);
  act(() => { vi.advanceTimersByTime(100); });
  for (const l of container.querySelectorAll<HTMLElement>(".wordmark .wl")) expect(l.getAttribute("style")).not.toMatch(/translate|rotate|scale|opacity|filter/);
  Reflect.deleteProperty(document.documentElement, "scrollHeight");
});
