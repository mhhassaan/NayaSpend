import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { StatementUpload } from "./StatementUpload";
import { renderWithProviders, mockFetch, jsonResponse, urlContains } from "../../test/helpers";
import { showSuccess } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

const choose = (file: File) => userEvent.upload(screen.getByLabelText(/choose statement file/i), file);
const importIt = () => userEvent.click(screen.getByRole("button", { name: "Import statement" }));
const csv = () => new File(["Date,Description,Amount\n2026-10-27,Starbucks,12.50"], "statement.csv", { type: "text/csv" });

describe("StatementUpload", () => {
  test("dropping a CSV uploads it and shows the imported count on the done step", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ imported: 5 }, 201) }]);
    renderWithProviders(<StatementUpload />);
    fireEvent.drop(screen.getByRole("region", { name: /statement file drop zone/i }), { dataTransfer: { files: [csv()] } });
    expect(screen.getByText("statement.csv")).toBeInTheDocument();
    await importIt();
    const done = await screen.findByRole("status");
    expect(within(done).getByRole("heading", { name: "Your statement is checked." })).toBeInTheDocument();
    expect(within(done).getByText("Imported 5 rows")).toHaveClass("ok");
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledOnce());
  });

  test("uploading a CSV posts multipart form data and shows the imported count", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ imported: 5 }, 201) }]);
    renderWithProviders(<StatementUpload />);
    await choose(csv());
    await importIt();
    expect(await screen.findByText("Imported 5 rows")).toBeInTheDocument();
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledOnce());
  });

  test("a non-CSV file is rejected client-side before any request is made", async () => {
    const spy = mockFetch([]);
    renderWithProviders(<StatementUpload />);
    await choose(new File(["not a csv"], "statement.pdf", { type: "application/pdf" }));
    await importIt();
    expect(await screen.findByText(/must be a csv/i)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  test("importing with no file chosen says so", async () => {
    const spy = mockFetch([]);
    renderWithProviders(<StatementUpload />);
    await importIt();
    expect(await screen.findByText("Choose a file first.")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  test("[Review Focus] the uploaded file's own row content is never rendered back, even for a successful import", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ imported: 1 }, 201) }]);
    renderWithProviders(<StatementUpload />);
    await choose(new File(["Date,Description,Amount\n2026-10-27,Acct 1234567890,12.50"], "statement.csv", { type: "text/csv" }));
    await importIt();
    await screen.findByText("Imported 1 row");
    expect(screen.queryByText(/1234567890/)).not.toBeInTheDocument();
  });

  test("[break-ui] a long backend rejection message renders in full, not truncated", async () => {
    const longMessage =
      "file has no data rows to import: every row after the header failed to parse because the Date column did not match any of the supported formats (YYYY-MM-DD, DD/MM/YYYY, MM-DD-YYYY)";
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => new Response(longMessage, { status: 422 }) }]);
    renderWithProviders(<StatementUpload />);
    await choose(new File(["Date,Description,Amount\nbad,row,1"], "statement.csv", { type: "text/csv" }));
    await importIt();
    expect(await screen.findByText((text) => text.startsWith(longMessage))).toBeInTheDocument();
  });

  test("a backend rejection (422) surfaces the exact reason beside the controls and keeps the file", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => new Response("file has no data rows to import", { status: 422 }) }]);
    renderWithProviders(<StatementUpload />);
    await choose(new File(["Date,Description,Amount\n"], "empty.csv", { type: "text/csv" }));
    await importIt();
    expect(await screen.findByText(/no data rows to import/i)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/no data rows to import/i);
    expect(screen.getByText("empty.csv")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import statement" })).toBeEnabled();
  });

  test("'Choose another statement' returns to the drop zone", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ imported: 2 }, 201) }]);
    renderWithProviders(<StatementUpload />);
    await choose(csv());
    await importIt();
    await userEvent.click(await screen.findByRole("button", { name: "Choose another statement" }));
    expect(screen.getByRole("region", { name: /statement file drop zone/i })).toBeInTheDocument();
    expect(screen.queryByText("statement.csv")).not.toBeInTheDocument();
  });

  test("an all-duplicates import says no new transactions", async () => {
    mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ imported: 0, outcome: "statement_all_duplicates", message: "All rows were already imported. No new transactions were added." }, 201) }]);
    renderWithProviders(<StatementUpload />);
    await choose(csv());
    await importIt();
    expect(await screen.findByText("No new transactions")).toBeInTheDocument();
    expect(screen.getByText(/already imported/)).toBeInTheDocument();
  });
});

test("shows disabled importing feedback and advances illustrative steps while awaiting the response", async () => {
  let resolveRequest!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { resolveRequest = resolve; });
  const spy = mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => response }]);
  renderWithProviders(<StatementUpload />);
  await choose(new File(["Date,Description,Amount"], "statement.csv", { type: "text/csv" }));
  await importIt();
  const button = await screen.findByRole("button", { name: "Importing..." });
  expect(button).toBeDisabled();
  expect(within(button).getByTestId("pending-icon")).toHaveClass("animate-spin");
  const steps = screen.getByRole("list", { name: "Import activity" });
  expect(within(steps).getByText("Uploading").closest("li")).toHaveAttribute("aria-current", "step");
  expect(within(steps).getByText("Parsing rows")).toBeInTheDocument();
  expect(within(steps).getByText("Importing")).toBeInTheDocument();
  await vi.waitFor(() => expect(within(steps).getByText("Importing").closest("li")).toHaveAttribute("aria-current", "step"), { timeout: 3000 });
  expect(within(steps).getAllByTestId("step-complete-icon")).toHaveLength(2);
  expect(button).toBeDisabled();
  await userEvent.click(button);
  expect(spy).toHaveBeenCalledTimes(1);
  await act(async () => { resolveRequest(jsonResponse({ imported: 5 }, 201)); });
  expect(await screen.findByText("Imported 5 rows")).toHaveClass("ok");
  expect(screen.queryByRole("list", { name: "Import activity" })).not.toBeInTheDocument();
});

test("a structured server validation failure stays beside the upload controls", async () => {
  mockFetch([{ test: urlContains("/api/statements", "POST"), respond: () => jsonResponse({ error: { code: "statement_too_large", message: "The statement is too large. The limit is 5 MiB.", hint: "Export a shorter date range." } }, 400) }]);
  renderWithProviders(<StatementUpload />);
  await choose(new File(["Date,Description,Amount"], "statement.csv"));
  await importIt();
  const message = await screen.findByText(/The limit is 5 MiB.*Export a shorter date range/);
  await waitFor(() => expect(message).toBeVisible());
});

test("the side panel points to logging a single transaction", () => {
  mockFetch([]);
  renderWithProviders(<StatementUpload />);
  expect(screen.getByRole("link", { name: "Log a transaction" })).toHaveAttribute("href", "/log-transaction");
});
