import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { LogMissedTransaction } from "./LogMissedTransaction";
import { renderWithProviders, mockFetch, jsonResponse, urlContains } from "../../test/helpers";
import { showSuccess } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

async function fill(vendor: string, amount: string, date = "2026-11-01") {
  await userEvent.type(screen.getByLabelText(/merchant/i), vendor);
  await userEvent.type(screen.getByLabelText(/^amount/i), amount);
  await userEvent.clear(screen.getByLabelText(/date/i));
  await userEvent.type(screen.getByLabelText(/date/i), date);
}
const check = () => userEvent.click(screen.getByRole("button", { name: "Check transaction" }));
const confirm = () => userEvent.click(screen.getByRole("button", { name: "Confirm transaction" }));

describe("LogMissedTransaction", () => {
  test("choose, check, then confirm posts to missed-transactions and shows the category it was logged as", async () => {
    mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => jsonResponse({ id: 1, category: "Coffee" }, 201) }]);
    renderWithProviders(<LogMissedTransaction />);
    expect(screen.getByRole("heading", { name: "Log a transaction", level: 1 })).toBeInTheDocument();
    await fill("Corner store", "10.00");
    await check();
    expect(await screen.findByRole("heading", { name: "Does this look right?" })).toBeInTheDocument();
    expect(screen.getByText(/Corner store · 1 Nov 2026 · Money out/)).toBeInTheDocument();
    await confirm();
    const done = await screen.findByRole("status");
    expect(within(done).getByRole("heading", { name: "Added to your captured activity." })).toBeInTheDocument();
    expect(within(done).getByText("Coffee")).toHaveClass("ok");
    expect(done).toHaveTextContent("Logged as");
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledOnce());
  });

  test("a validation failure from the backend shows the error inline and keeps the entry", async () => {
    mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => new Response("amountCents must be a positive integer", { status: 400 }) }]);
    renderWithProviders(<LogMissedTransaction />);
    await fill("x", "0.01");
    await check();
    await confirm();
    expect(await screen.findByText(/amountCents must be a positive integer/i)).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm transaction" })).toBeEnabled();
  });

  test("the check step refuses a missing merchant, a zero amount or a missing date, without any request", async () => {
    const spy = mockFetch([]);
    renderWithProviders(<LogMissedTransaction />);
    await check();
    expect(await screen.findByText("Enter a merchant name.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/merchant/i), "Store");
    await check();
    expect(await screen.findByText("Enter an amount greater than zero.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^amount/i), "10");
    await userEvent.clear(screen.getByLabelText(/date/i));
    await check();
    expect(await screen.findByText("Choose a date.")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  test("[break-ui] a non-Latin merchant name and a fractional amount round-trip without NaN", async () => {
    const spy = mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => jsonResponse({ id: 1, category: "Uncategorized" }, 201) }]);
    renderWithProviders(<LogMissedTransaction />);
    await fill("نور الهدى عبد الرحمن", "12345678.9");
    await check();
    await confirm();
    await screen.findByText("Uncategorized");
    const [, init] = spy.mock.calls[0];
    const body = JSON.parse(init!.body as string);
    expect(body.amountCents).toBe(-1234567890);
    expect(body.vendorRaw).toBe("نور الهدى عبد الرحمن");
  });

  test("'Add another' starts a clean entry", async () => {
    mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => jsonResponse({ id: 1, category: "Coffee" }, 201) }]);
    renderWithProviders(<LogMissedTransaction />);
    await fill("Corner store", "10.00");
    await check();
    await confirm();
    await screen.findByText("Coffee");
    await userEvent.click(screen.getByRole("button", { name: "Add another" }));
    expect(screen.getByLabelText(/merchant/i)).toHaveValue("");
    expect(screen.getByLabelText(/^amount/i)).toHaveValue("");
  });

  test("'Edit entry' goes back to the form with the values still there", async () => {
    mockFetch([]);
    renderWithProviders(<LogMissedTransaction />);
    await fill("Corner store", "10");
    await check();
    await userEvent.click(await screen.findByRole("button", { name: "Edit entry" }));
    expect(screen.getByLabelText(/merchant/i)).toHaveValue("Corner store");
    expect(screen.getByLabelText(/^amount/i)).toHaveValue("10");
  });
});

test("disables the confirm button and shows a spinner until logging resolves", async () => {
  let resolveRequest!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { resolveRequest = resolve; });
  const spy = mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => response }]);
  renderWithProviders(<LogMissedTransaction />);
  await fill("Store", "10");
  await check();
  await confirm();
  const button = await screen.findByRole("button", { name: "Logging..." });
  expect(button).toBeDisabled();
  expect(within(button).getByTestId("pending-icon")).toHaveClass("animate-spin");
  await userEvent.click(button);
  expect(spy).toHaveBeenCalledTimes(1);
  await act(async () => { resolveRequest(jsonResponse({ id: 1, category: "Coffee" }, 201)); });
  expect(await screen.findByText("Coffee")).toHaveClass("ok");
  expect(screen.queryByTestId("pending-icon")).not.toBeInTheDocument();
});

test.each([
  [null, "1559.13", -155913],
  ["Money in", "1559.13", 155913],
  [null, "-1559.13", -155913],
  ["Money in", "-1559.13", 155913],
] as const)("logging uses direction %s for typed magnitude %s", async (direction, typed, expected) => {
  const spy = mockFetch([{ test: urlContains("/api/missed-transactions", "POST"), respond: () => jsonResponse({ id: 1, category: "Coffee" }, 201) }]);
  renderWithProviders(<LogMissedTransaction />);
  const toggle = within(screen.getByRole("group", { name: "Transaction direction" }));
  expect(toggle.getByRole("button", { name: "Money out" })).toHaveAttribute("aria-pressed", "true");
  if (direction) await userEvent.click(toggle.getByRole("button", { name: direction }));
  await fill("Store", typed);
  await check();
  await confirm();
  await screen.findByText("Coffee");
  expect(JSON.parse(spy.mock.calls[0][1]!.body as string).amountCents).toBe(expected);
});

test("the side panel points to the statement upload page", () => {
  mockFetch([]);
  renderWithProviders(<LogMissedTransaction />);
  expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveAttribute("href", "/statement-upload");
});
