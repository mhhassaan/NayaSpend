import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Subscriptions } from "./Subscriptions";
import type { SubscriptionData, SubscriptionRow } from "../api/subscriptions";
import { setSessionUser } from "../lib/session";
import { diff, patchData, removeRow } from "../components/subscriptions/model";
import { readFileSync } from "node:fs";
import { showError } from "../components";
import { jsonResponse, renderWithProviders } from "../../test/helpers";

vi.mock("../components", async (importOriginal) => ({ ...await importOriginal<typeof import("../components")>(), showSuccess: vi.fn(), showError: vi.fn() }));

// The server's "today" in every fixture, and the clock the page sees.
const T = "2026-11-28";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T14:00:00+05:00"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); setSessionUser(null); });

function row(o: Partial<SubscriptionRow> = {}): SubscriptionRow {
  const r: SubscriptionRow = {
    id: 1, displayName: "Netflix", kind: "subscription", status: "active", amountCents: 110000, interval: "monthly", nextDueDate: null, firstSeenOn: "2026-01-10",
    lastChargedOn: null, trialEndsOn: null, source: "known_vendor", convertedFromTrial: 0, cardLabel: "NayaPay Visa ••4821", authorizedOn: null, daysUntilDue: null,
    overdue: false, daysSinceAuthorized: 0, daysLeft: null, chargeHistory: [], ...o,
  };
  r.daysUntilDue = r.nextDueDate ? diff(T, r.nextDueDate) : null;
  r.overdue = r.status === "active" && r.daysUntilDue != null && r.daysUntilDue < 0;
  r.daysLeft = r.trialEndsOn ? diff(T, r.trialEndsOn) : null;
  return r;
}
const trial = (o: Partial<SubscriptionRow> = {}) => row({ id: 4, displayName: "Disney+ Hotstar", kind: "trial", status: "watching", amountCents: 69900, interval: "monthly", trialEndsOn: "2026-11-29", authorizedOn: "2026-11-22", source: "authorization", ...o });
function data(o: Partial<SubscriptionData> = {}): SubscriptionData {
  return { connected: true, summary: { activeCount: 0, trialCount: 0, trialsEndingSoonCount: 0, monthlyEquivalentCents: 0, nextDue: null, dueNext7DaysCents: 0 }, subscriptions: [], trials: [], ended: [], ...o };
}
const netflix = () => row({ id: 1, displayName: "Netflix", amountCents: 110000, nextDueDate: "2026-11-30", lastChargedOn: "2026-10-30", chargeHistory: [{ date: "2026-09-30", amountCents: 90000 }, { date: "2026-10-30", amountCents: 110000 }] });
const spotify = () => row({ id: 2, displayName: "Spotify", amountCents: 89900, nextDueDate: "2026-12-04" });
const gym = () => row({ id: 3, displayName: "Shapes Fitness", amountCents: 7200000, interval: "yearly", nextDueDate: "2027-02-14" });
const filled = () => data({ subscriptions: [netflix(), spotify(), gym()], trials: [trial()], ended: [row({ id: 7, displayName: "Daraz.pk", status: "dismissed", amountCents: 349900, lastChargedOn: "2026-11-25" })] });

type Call = { url: string; method: string; body?: Record<string, unknown> };
type Opts = { failPatch?: boolean; rescan?: (n: number) => Response | Promise<Response>; onRefresh?: (s: SubscriptionData) => SubscriptionData; failList?: boolean };
/** A small stateful server: PATCH / DELETE / POST change what the next GET returns. */
function backend(initial: SubscriptionData, opts: Opts = {}) {
  let state = initial, rescans = 0, listFails = opts.failList ?? false;
  const calls: Call[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, method, body });
    if (method === "GET" && /\/api\/subscriptions$/.test(url)) return listFails ? new Response("down", { status: 500 }) : jsonResponse(state);
    const one = url.match(/\/api\/subscriptions\/(\d+)$/);
    if (one && method === "PATCH") {
      if (opts.failPatch) return jsonResponse({ error: { code: "invalid_input", message: "That did not save." } }, 400);
      const id = Number(one[1]);
      state = patchData(state, id, body as never, T);
      return jsonResponse([...state.subscriptions, ...state.trials, ...state.ended].find((r) => r.id === id));
    }
    if (one && method === "DELETE") { state = removeRow(state, Number(one[1])); return new Response(null, { status: 204 }); }
    if (method === "POST" && /\/api\/subscriptions$/.test(url)) {
      const created = row({ id: 99, displayName: String(body?.name), amountCents: (body?.amountCents as number | null) ?? null, interval: (body?.interval as never) ?? null, nextDueDate: (body?.nextDueDate as string | null) ?? null, source: "manual" });
      state = { ...state, subscriptions: [...state.subscriptions, created] };
      return jsonResponse(created);
    }
    if (method === "POST" && url.endsWith("/subscriptions/rescan")) return opts.rescan ? opts.rescan(++rescans) : jsonResponse({ fetched: 0, newAuthorizations: 0, nextPageToken: null });
    if (method === "POST" && url.endsWith("/subscriptions/refresh")) { if (opts.onRefresh) state = opts.onRefresh(state); return jsonResponse({ detected: 1 }); }
    throw new Error(`no handler for ${method} ${url}`);
  });
  vi.stubGlobal("fetch", spy);
  return { calls, spy, fixList: () => { listFails = false; }, patches: () => calls.filter((c) => c.method === "PATCH") };
}
const css = readFileSync("src/components/subscriptions/subscriptions.css", "utf8");
const loaded = async () => { await screen.findByRole("tablist", { name: "Show" }); };
const tile = (name: RegExp) => screen.getByRole("button", { name });
const hero = () => document.getElementById("sp-hero") as HTMLElement;
const summary = () => document.getElementById("sp-hsum") as HTMLElement;

describe("states", () => {
  test("loading skeleton, then the filled page with its hero numbers", async () => {
    setSessionUser({ id: 1, email: "h@example.com", displayName: "Hassaan Ali" });
    backend(filled());
    renderWithProviders(<Subscriptions />);
    expect(screen.getByTestId("subscriptions-skeleton")).toBeInTheDocument();
    await loaded();
    expect(screen.queryByTestId("subscriptions-skeleton")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Hassaan\..*3 subscriptions are on your card\./);
    // 1,100 + 899 + 72,000 / 12 = 7,999 a month, 95,988 a year; unknown amounts would be called out
    expect(screen.getByText("Every month").parentElement).toHaveTextContent("7,999");
    expect(screen.getByText("Every month").parentElement).toHaveTextContent("monthly equivalent");
    expect(screen.getByText("Every year").parentElement).toHaveTextContent("95,988");
    expect(within(hero()).getByText("Next 30 days")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /All/ })).toHaveAttribute("aria-selected", "true");
    // nothing selected: the detail shows the soonest renewals
    expect(screen.getByText("Coming up first")).toBeInTheDocument();
  });

  test("load error offers Try again, which reloads", async () => {
    const be = backend(filled(), { failList: true });
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByText("That didn't load")).toBeInTheDocument();
    be.fixList();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await loaded();
  });

  test("not connected: connect Gmail or add one by hand", async () => {
    backend(data({ connected: false }));
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "/capture-health");
    expect(screen.getByRole("button", { name: "Add one yourself" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Scan email history" })).not.toBeInTheDocument();
    expect(screen.getByText("How subscriptions are found")).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
  });

  test("connected but nothing found: scan is offered", async () => {
    backend(data());
    renderWithProviders(<Subscriptions />);
    expect(await screen.findByText("Gmail is connected. Nothing on your card yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scan email history" })).toBeInTheDocument();
    expect(screen.getByText("Nothing found yet")).toBeInTheDocument();
  });

  test("all ended: what you no longer pay, and Bring back refills the page", async () => {
    const be = backend(data({ ended: [row({ id: 7, displayName: "Daraz.pk", status: "dismissed", amountCents: 349900, nextDueDate: null, lastChargedOn: "2026-11-25" })] }));
    renderWithProviders(<Subscriptions />);
    await screen.findByRole("button", { name: "Bring back Daraz.pk" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Nothing active is charging your card/);
    expect(summary()).toHaveTextContent("What you ended was about Rs. 3,499 a month, Rs. 41,988 a year.");
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Bring back Daraz.pk" }));
    expect(be.patches()[0].body).toEqual({ status: "active" });
    // the S2 bug: the page must re-render into the filled state
    expect(await screen.findByRole("tablist", { name: "Show" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/1 subscription is on your card/);
    expect(screen.getByRole("option", { name: /Daraz\.pk/ })).toBeInTheDocument();
    expect(screen.getByText("Daraz.pk is back on your card.")).toBeInTheDocument();
  });
});

describe("the card", () => {
  const withCards = (labels: (string | null)[]) => data({ subscriptions: labels.map((cardLabel, i) => row({ id: i + 1, displayName: `Plan ${i}`, nextDueDate: "2026-12-05", cardLabel })) });
  test("several cards: the most common one, then how many others", async () => {
    backend(withCards(["Visa ••1111", "Visa ••1111", "HBL ••2222", "Meezan ••3333"]));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(hero().querySelector(".sp-cardlab")).toHaveTextContent("Visa ••1111");
    expect(hero().querySelector(".sp-cardlab")).toHaveTextContent("and 2 other cards");
  });
  test("one other card reads in the singular", async () => {
    backend(withCards(["Visa ••1111", "Visa ••1111", "HBL ••2222"]));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(hero().querySelector(".sp-cardlab")).toHaveTextContent("and 1 other card");
    expect(hero().querySelector(".sp-cardlab")).not.toHaveTextContent("other cards");
  });
  test("no labels at all: Your NayaPay card, and each detail says the card is not recorded", async () => {
    backend(withCards([null, null]));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(hero().querySelector(".sp-cardlab")).toHaveTextContent("Your NayaPay card");
    expect(hero().querySelector(".sp-cardlab")).not.toHaveTextContent("other card");
    await userEvent.click(screen.getByRole("option", { name: /Plan 0/ }));
    expect(screen.getByRole("region", { name: /Details: Plan 0/ })).toHaveTextContent("Card not recorded");
  });
  test("a detail shows its own card", async () => {
    backend(withCards(["Visa ••1111", "HBL ••2222"]));
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Plan 1/ }));
    expect(screen.getByRole("region", { name: /Details: Plan 1/ })).toHaveTextContent("HBL ••2222");
  });
  test("the card keeps its 190:266 shape at every width", () => {
    expect(css).toMatch(/\.sp-npcard\{[^}]*height:auto;aspect-ratio:190\/266;flex-shrink:0/);
    expect(css).toMatch(/\.sp-hc-l\{grid-template-columns:max-content minmax\(0,1fr\)\}/);
  });
});

describe("the 30-day calendar", () => {
  const crowd = () => data({
    subscriptions: [
      row({ id: 11, displayName: "Alpha Plan", amountCents: 500000, nextDueDate: "2026-12-01" }),
      row({ id: 12, displayName: "Beta Plan", amountCents: 300000, nextDueDate: "2026-12-01" }),
      row({ id: 13, displayName: "Gamma Plan", amountCents: 100000, nextDueDate: "2026-12-01" }),
    ],
    trials: [trial({ id: 14, displayName: "Delta Trial", trialEndsOn: "2026-12-01", authorizedOn: "2026-11-20" })],
  });

  test("a crowded day shows one tile and +N, and +N reads the whole day out", async () => {
    backend(crowd());
    renderWithProviders(<Subscriptions />);
    await loaded();
    const strip = screen.getByRole("group", { name: "Renewals in the next 30 days" });
    expect(within(strip).getByRole("button", { name: /^Alpha Plan, Rs\. 5,000, renews Tue 1 Dec/ })).toBeInTheDocument();
    expect(within(strip).queryByRole("button", { name: /^Beta Plan, Rs\./ })).not.toBeInTheDocument();
    expect(within(strip).queryByRole("button", { name: /^Delta Trial, free trial/ })).not.toBeInTheDocument();
    const more = within(strip).getByRole("button", { name: /^3 more on Tue 1 Dec: Beta Plan, Gamma Plan, Delta Trial/ });
    expect(more).toHaveTextContent("+3");
    act(() => more.focus());
    expect(summary()).toHaveTextContent("Tue 1 Dec · 3 renewals and 1 trial ending · about Rs. 9,000 · Alpha Plan, Beta Plan and 2 more");
    act(() => more.blur());
    expect(summary()).toHaveTextContent(/leaves your card in the next 7 days/);
  });

  test("hovering +N reads the day too, and clicking it opens the first hidden one", async () => {
    backend(crowd());
    renderWithProviders(<Subscriptions />);
    await loaded();
    const more = screen.getByRole("button", { name: /^3 more on Tue 1 Dec/ });
    await userEvent.hover(more);
    expect(summary()).toHaveTextContent("3 renewals and 1 trial ending");
    await userEvent.click(more);
    expect(screen.getByRole("heading", { level: 2, name: "Beta Plan" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Beta Plan/ })).toHaveAttribute("aria-selected", "true");
  });

  test("two on a day both show, with no +N", async () => {
    backend(data({ subscriptions: [row({ id: 1, displayName: "One", nextDueDate: "2026-12-02" }), row({ id: 2, displayName: "Two", nextDueDate: "2026-12-02" })] }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(screen.getByRole("button", { name: /^One, Rs\./ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Two, Rs\./ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /more on/ })).not.toBeInTheDocument();
  });

  test("late renewals are pinned at the start, and a crowd of them follows the same rule", async () => {
    backend(data({ subscriptions: [1, 2, 3].map((i) => row({ id: i, displayName: `Late ${i}`, amountCents: i * 100000, nextDueDate: `2026-11-2${i}` })) }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/3 subscriptions are on your card/);
    expect(hero().querySelector(".sp-facts")).toHaveTextContent("3 renewals are late");
    const more = screen.getByRole("button", { name: /^2 more late renewals: / });
    act(() => more.focus());
    expect(summary()).toHaveTextContent(/3 renewals late/);
  });

  test("a strip icon selects that row, switching tab if needed", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: /Trials/ }));
    expect(screen.queryByRole("option", { name: /Netflix/ })).not.toBeInTheDocument();
    await userEvent.click(tile(/^Netflix, Rs\. 1,100, renews/));
    expect(screen.getByRole("tab", { name: /All/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /Netflix/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: /Details: Netflix/ })).toBeInTheDocument();
    expect(tile(/^Netflix, Rs\. 1,100, renews/)).toHaveAttribute("aria-pressed", "true");
    // and a trial's ring goes to the Trials tab
    await userEvent.click(tile(/^Disney\+ Hotstar, free trial ends/));
    expect(screen.getByRole("tab", { name: /Trials/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: /Details: Disney\+ Hotstar/ })).toHaveTextContent("Free trial");
  });

  test("a share segment selects too, and hovering a tile reads it in the summary line", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.hover(tile(/^Spotify, Rs\. 899, renews/));
    expect(summary()).toHaveTextContent("Spotify · Fri 4 Dec · Rs. 899");
    await userEvent.unhover(tile(/^Spotify, Rs\. 899, renews/));
    await userEvent.click(screen.getByRole("button", { name: /^Spotify, \d+% of the monthly total/ }));
    expect(screen.getByRole("option", { name: /Spotify/ })).toHaveAttribute("aria-selected", "true");
  });

  test("weekly plans repeat as dots", async () => {
    backend(data({ subscriptions: [row({ id: 1, displayName: "Careem Plus", interval: "weekly", amountCents: 12900, nextDueDate: "2026-12-02" })] }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(document.querySelectorAll(".sp-rp").length).toBe(3); // 9, 16, 23 Dec
  });
});

describe("the list and detail", () => {
  test("a subscription's detail: charges, a price rise, paid so far, next three renewals", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    const d = screen.getByRole("region", { name: /Details: Netflix/ });
    expect(d).toHaveTextContent("Price rose in Oct");
    expect(d).toHaveTextContent("With you since Jan");
    expect(d).toHaveTextContent("Rs. 2,000 paid so far");
    expect(within(d).getByRole("img", { name: /^Next 3 renewals: 30 Nov, 30 Dec, 30 Jan/ })).toBeInTheDocument();
    expect(d).toHaveTextContent("NayaPay Visa ••4821");
  });

  test("Edit changes the amount, interval and next date with one PATCH", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const amount = screen.getByLabelText("Amount (Rs.)");
    await userEvent.clear(amount);
    await userEvent.type(amount, "2,000.50");
    await userEvent.selectOptions(screen.getByLabelText("How often"), "yearly");
    await userEvent.click(screen.getByRole("button", { name: /^Next charge:/ }));
    await userEvent.click(within(screen.getByRole("dialog", { name: /next charge/i })).getByRole("button", { name: "Next month" }));
    await userEvent.click(screen.getByRole("button", { name: "Sunday, 20 December 2026" }));
    expect(screen.getByRole("button", { name: /^Next charge:/ })).toHaveTextContent("Sun, 20 Dec 2026");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(be.patches()).toHaveLength(1));
    expect(be.patches()[0].url).toMatch(/\/subscriptions\/1$/);
    expect(be.patches()[0].body).toEqual({ name: "Netflix", amountCents: 200050, interval: "yearly", nextDueDate: "2026-12-20" });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Details: Netflix/ })).toHaveTextContent("2,001");
  });

  test("Edit refuses an empty name or a bad amount without calling the server", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.clear(screen.getByLabelText("Amount (Rs.)"));
    await userEvent.type(screen.getByLabelText("Amount (Rs.)"), "lots");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/Enter an amount in rupees/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Give it a name.")).toBeInTheDocument();
    expect(be.patches()).toHaveLength(0);
  });

  test("a failed save rolls back and says so", async () => {
    const be = backend(filled(), { failPatch: true });
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    await userEvent.click(screen.getByRole("button", { name: "Not a subscription" }));
    await waitFor(() => expect(be.patches()).toHaveLength(1));
    expect(await screen.findByText(/^That did not save./)).toBeInTheDocument();
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("That did not save."));
    expect(screen.getByRole("option", { name: /Netflix/ })).toBeInTheDocument();
  });

  test("Not a subscription moves it to ended, and Undo brings it back", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    await userEvent.click(screen.getByRole("button", { name: "Not a subscription" }));
    expect(be.patches()[0].body).toEqual({ status: "dismissed" });
    expect(await screen.findByText("Netflix moved to ended & dismissed.")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Netflix/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/2 subscriptions are on your card/);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(be.patches()).toHaveLength(2));
    expect(be.patches()[1].body).toEqual({ status: "active" });
    expect(await screen.findByRole("option", { name: /Netflix/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/3 subscriptions are on your card/);
  });

  test("Bring back from the Ended tab", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: /Ended/ }));
    expect(screen.getByText("Dismissed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Bring back Daraz.pk" }));
    expect(be.patches()[0].body).toEqual({ status: "active" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Bring back Daraz.pk" })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("tab", { name: /All/ }));
    expect(await screen.findByRole("option", { name: /Daraz\.pk/ })).toBeInTheDocument();
  });

  test("Keep it turns a trial into a subscription", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: /Trials/ }));
    await userEvent.click(screen.getByRole("option", { name: /Disney/ }));
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(be.patches()[0].body).toEqual({ kind: "subscription", status: "active" });
    expect(await screen.findByText("Disney+ Hotstar is now a subscription.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("option", { name: /Disney/ })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("tab", { name: /All/ }));
    expect(screen.getByRole("option", { name: /Disney/ })).toBeInTheDocument();
  });

  test("Not a trial dismisses it", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: /Trials/ }));
    await userEvent.click(screen.getByRole("option", { name: /Disney/ }));
    await userEvent.click(screen.getByRole("button", { name: "Not a trial" }));
    expect(be.patches()[0].body).toEqual({ status: "dismissed" });
  });

  test("trial length is 7, 14 or 30 days only", async () => {
    const be = backend(data({ trials: [trial({ id: 5, displayName: "Duolingo Super", trialEndsOn: null, amountCents: null, authorizedOn: "2026-11-26" })] , subscriptions: [netflix()] }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: /Trials/ }));
    await userEvent.click(screen.getByRole("option", { name: /Duolingo/ }));
    const chips = screen.getByRole("group", { name: "Trial length" });
    expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual(["7 days", "14 days", "30 days"]);
    await userEvent.click(within(chips).getByRole("button", { name: "14 days" }));
    expect(be.patches()[0].body).toEqual({ trialDays: 14 });
    expect(await screen.findByText("Trial length set to 14 days.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("region", { name: /Details: Duolingo/ })).toHaveTextContent("Ends in 12 days"));
    expect(within(screen.getByRole("group", { name: "Trial length" })).getByRole("button", { name: "14 days" })).toHaveAttribute("aria-pressed", "true");
  });

  test("an unknown amount shows ? on the strip, is left out of the totals, and can be saved", async () => {
    const be = backend(data({ subscriptions: [netflix(), row({ id: 8, displayName: "ChatGPT Plus", amountCents: null, nextDueDate: "2026-12-09", source: "authorization" })] }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(screen.getByRole("button", { name: /^ChatGPT Plus, amount unknown, renews/ })).toHaveTextContent("?");
    expect(screen.getByText("Every month").parentElement).toHaveTextContent("1,100");
    expect(screen.getByText("Every month").parentElement).toHaveTextContent("(1 amount unknown)");
    await userEvent.click(screen.getByRole("option", { name: /ChatGPT/ }));
    const d = screen.getByRole("region", { name: /Details: ChatGPT/ });
    expect(d).toHaveTextContent("Amount unknown");
    await userEvent.click(within(d).getByRole("button", { name: "Save amount" }));
    expect(within(d).getByRole("alert")).toHaveTextContent(/Enter an amount/);
    expect(be.patches()).toHaveLength(0);
    await userEvent.type(within(d).getByLabelText("Amount in rupees"), "2000");
    await userEvent.click(within(d).getByRole("button", { name: "Save amount" }));
    expect(be.patches()[0].body).toEqual({ amountCents: 200000 });
    await waitFor(() => expect(screen.getByText("Every month").parentElement).toHaveTextContent("3,100"));
    expect(screen.getByText("Every month").parentElement).not.toHaveTextContent("unknown");
  });

  test("only something you added can be deleted", async () => {
    const be = backend(data({ subscriptions: [netflix(), row({ id: 9, displayName: "Gym fee", source: "manual", nextDueDate: "2026-12-05" })] }));
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("option", { name: /Gym fee/ }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(be.calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(be.calls.some((c) => c.method === "DELETE" && /\/subscriptions\/9$/.test(c.url))).toBe(true));
    await waitFor(() => expect(screen.queryByRole("option", { name: /Gym fee/ })).not.toBeInTheDocument());
  });

  test("keyboard: arrows move through the list and the tabs", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    const list = screen.getByRole("listbox", { name: "Subscriptions" });
    act(() => list.focus());
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: /Netflix/ })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: /Spotify/ })).toHaveAttribute("aria-selected", "true");
    const all = screen.getByRole("tab", { name: /All/ });
    act(() => all.focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /Trials/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("add and scan", () => {
  test("Add a subscription posts what was typed and selects it", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "+ Add a subscription" }));
    const dlg = screen.getByRole("dialog", { name: "Add a subscription" });
    await userEvent.click(within(dlg).getByRole("button", { name: "Add it" }));
    expect(within(dlg).getByText("Give it a name first.")).toBeInTheDocument();
    await userEvent.type(within(dlg).getByLabelText("Name"), "Nayatel");
    await userEvent.type(within(dlg).getByLabelText("Amount (Rs.)"), "4,999");
    await userEvent.selectOptions(within(dlg).getByLabelText("How often"), "quarterly");
    await userEvent.click(within(dlg).getByRole("button", { name: "Next charge: no date chosen" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: /next charge, choose a date/i })).getByRole("button", { name: "Next month" }));
    await userEvent.click(screen.getByRole("button", { name: "Tuesday, 15 December 2026" }));
    await userEvent.click(within(dlg).getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(be.calls.find((c) => c.method === "POST")).toBeDefined());
    expect(be.calls.find((c) => c.method === "POST")!.body).toEqual({ name: "Nayatel", amountCents: 499900, interval: "quarterly", nextDueDate: "2026-12-15" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("option", { name: /Nayatel/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: /Details: Nayatel/ })).toHaveTextContent("Added by you");
  });

  test("Add one yourself from the empty page works too", async () => {
    const be = backend(data());
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: "Add one yourself" }));
    await userEvent.type(screen.getByLabelText("Name"), "Gym");
    await userEvent.click(screen.getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(be.calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Gym", amountCents: null, interval: "monthly", nextDueDate: null }));
    expect(await screen.findByRole("tablist", { name: "Show" })).toBeInTheDocument();
  });

  test("Escape closes the add dialog", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "+ Add a subscription" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("scanning shows live progress, then the new rows, then the list", async () => {
    let release: (r: Response) => void = () => undefined;
    const second = new Promise<Response>((r) => { release = r; });
    const be = backend(data(), {
      rescan: (n) => (n === 1 ? jsonResponse({ fetched: 2, newAuthorizations: 1, nextPageToken: "next" }) : second),
      onRefresh: (s) => ({ ...s, subscriptions: [row({ id: 20, displayName: "Notion Plus", amountCents: 280000, nextDueDate: "2026-12-14" })] }),
    });
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: "Scan email history" }));
    await waitFor(() => expect(document.querySelector(".sp-scan-n")).toHaveTextContent("Checked 2 emails · found 1 so far"));
    expect(screen.getByRole("progressbar", { name: "Email scan" })).toHaveAttribute("aria-valuetext", "2 emails checked");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Looking through your email, 1 found so far/);
    expect(screen.getByRole("button", { name: "Stop scan" })).toBeInTheDocument();
    release(jsonResponse({ fetched: 2, newAuthorizations: 0, nextPageToken: null }));
    await waitFor(() => expect(document.querySelector(".sp-scan-n")).toHaveTextContent("Done. Checked 4 emails · found 1"));
    const rescans = be.calls.filter((c) => c.url.endsWith("/rescan"));
    expect(rescans.map((c) => c.body)).toEqual([{}, { pageToken: "next" }]);
    expect(be.calls.some((c) => c.url.endsWith("/refresh"))).toBe(true);
    expect(screen.getByText("Notion Plus")).toBeInTheDocument();
    // the new subscription is already on the strip
    expect(screen.getByRole("button", { name: /^Notion Plus, Rs\. 2,800, renews/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "See my subscriptions" }));
    expect(await screen.findByRole("option", { name: /Notion Plus/ })).toBeInTheDocument();
  });

  test("a failed scan can be resumed from the last saved page", async () => {
    let n = 0;
    const be = backend(data(), {
      rescan: () => { n += 1; if (n === 1) return jsonResponse({ fetched: 3, newAuthorizations: 0, nextPageToken: "p2" }); if (n === 2) return new Response("down", { status: 500 }); return jsonResponse({ fetched: 1, newAuthorizations: 0, nextPageToken: null }); },
    });
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: "Scan email history" }));
    await userEvent.click(await screen.findByRole("button", { name: "Resume scan" }));
    await waitFor(() => expect(document.querySelector(".sp-scan-n")).toHaveTextContent(/Done\. Checked 1 emails/));
    expect(be.calls.filter((c) => c.url.endsWith("/rescan")).map((c) => c.body)).toEqual([{}, { pageToken: "p2" }, { pageToken: "p2" }]);
    expect(showError).toHaveBeenCalled();
  });

  test("Stop scan returns to the page and keeps the place for later", async () => {
    backend(data(), { rescan: () => new Promise<Response>(() => undefined) });
    renderWithProviders(<Subscriptions />);
    await userEvent.click(await screen.findByRole("button", { name: "Scan email history" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop scan" }));
    expect(await screen.findByText("Gmail is connected. Nothing on your card yet.")).toBeInTheDocument();
    expect(screen.getByText("Scan stopped. You can resume it from the menu.")).toBeInTheDocument();
  });

  test("the header menu scans, and shows ended & dismissed", async () => {
    backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Scan email history" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Show ended & dismissed" }));
    expect(screen.getByRole("tab", { name: /Ended/ })).toHaveAttribute("aria-selected", "true");
  });

  test("when not connected the menu offers Connect Gmail instead of a scan", async () => {
    backend(data({ connected: false }));
    renderWithProviders(<Subscriptions />);
    await screen.findByText("Not connected");
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Connect Gmail" })).toHaveAttribute("href", "/capture-health");
    expect(screen.queryByRole("menuitem", { name: "Scan email history" })).not.toBeInTheDocument();
  });
});

describe("dev-only worst-case data", () => {
  test("off unless ?data=worst is in the address: the real list is fetched", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />);
    await loaded();
    expect(be.calls.some((c) => c.method === "GET")).toBe(true);
    expect(screen.queryByRole("button", { name: /Microsoft 365/ })).not.toBeInTheDocument();
  });

  test("?data=worst swaps in the fixture without touching the network", async () => {
    const be = backend(filled());
    renderWithProviders(<Subscriptions />, { initialEntries: ["/subscriptions?data=worst"] });
    await loaded();
    expect(be.calls).toHaveLength(0);
    // 6 renewals + 2 trial ends on one day: one tile and "+7"
    const more = screen.getByRole("button", { name: /^7 more on Tue 1 Dec/ });
    expect(more).toHaveTextContent("+7");
    act(() => more.focus());
    expect(summary()).toHaveTextContent(/Tue 1 Dec · 6 renewals and 2 trials ending · about Rs\. 155,496 \(1 amount unknown\)/);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/subscriptions are on your card/);
    // a second late renewal shares the pinned cell with the first
    expect(hero().querySelector(".sp-lt-l")).toHaveTextContent("7 days late, 3 days late");
    // worst-case data is read-only
    await userEvent.click(screen.getByRole("option", { name: /Netflix/ }));
    await userEvent.click(screen.getByRole("button", { name: "Not a subscription" }));
    expect(showError).toHaveBeenCalled();
    expect(be.calls).toHaveLength(0);
  });

  test("a production build ignores ?data=worst", async () => {
    vi.stubEnv("DEV", false);
    const be = backend(filled());
    renderWithProviders(<Subscriptions />, { initialEntries: ["/subscriptions?data=worst"] });
    await loaded();
    expect(be.calls.some((c) => c.method === "GET")).toBe(true);
    expect(screen.queryByRole("button", { name: /7 more on/ })).not.toBeInTheDocument();
  });
});
