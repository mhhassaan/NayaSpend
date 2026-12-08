import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { StatementUpload } from "./StatementUpload";
import { renderWithProviders, mockFetch, jsonResponse } from "../../test/helpers";
import { showError } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) };
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

const REF = "a".repeat(64);
const CSV = "Date,Description,Amount\n2026-11-27,Foodpanda,-1250\n2026-11-26,Kolachi,-1850\n2026-11-25,Careem,-450\n2026-11-24,Broken,garbage\n";
const csv = (name = "statement.csv", body = CSV) => new File([body], name, { type: "text/csv" });

const rows = [
  { rowIndex: 0, outcome: "matched", date: "2026-11-27", vendor: "Foodpanda", amountCents: -125000, email: { vendor: "Foodpanda", date: "2026-11-28", logoFileId: null } },
  { rowIndex: 1, outcome: "new", date: "2026-11-26", vendor: "Kolachi", amountCents: -185000 },
  { rowIndex: 2, outcome: "already", date: "2026-11-25", vendor: "Careem", amountCents: -45000 },
  { rowIndex: 3, outcome: "unreadable", reason: "The amount \"garbage\" isn't a number we can read. Amounts look like -1,250 or 1250.50.", excerpt: "Date: 2026-11-24 · Amount: garbage" },
];
const preview = (over: Record<string, unknown> = {}) => ({
  dryRun: true, fileRef: REF, outcome: "statement_partial", counts: { total: 4, added: 2, matched: 1, alreadyThere: 1, needsReview: 1 },
  from: "2026-11-26", to: "2026-11-27", spentCents: 310000, gotCents: 0, rows, ...over,
});
const upload = { fileRef: REF, outcome: "statement_partial", total: 4, added: 2, matched: 1, alreadyThere: 1, needsReview: 1, imported: 4, inserted: 3 };

const stmtTx = (id: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, amount: -100000, date, vendorRaw: "Kolachi", vendorNormalized: "kolachi", category: "Food & Dining", source: "statement_import", provenance: "{}",
  reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...extra,
});
type Opts = { dry?: () => Response; add?: () => Response; del?: () => Response; history?: unknown[] };
function setup(o: Opts = {}) {
  const spy = mockFetch([
    { test: (u, m) => m === "GET" && u.includes("/api/transactions"), respond: () => jsonResponse(o.history ?? []) },
    { test: (u, m) => m === "POST" && u.includes("/api/statements") && u.includes("dryRun=1"), respond: o.dry ?? (() => jsonResponse(preview())) },
    { test: (u, m) => m === "POST" && u.includes("/api/statements") && !u.includes("dryRun"), respond: o.add ?? (() => jsonResponse(upload, 201)) },
    { test: (u, m) => m === "DELETE" && u.includes(`/api/statements/${REF}`), respond: o.del ?? (() => jsonResponse({ fileRef: REF, removed: 3, kept: 0, pairsReset: 1 })) },
  ]);
  renderWithProviders(<StatementUpload />);
  return spy;
}
const calls = (spy: ReturnType<typeof setup>, method: string, part?: string) =>
  spy.mock.calls.filter(([u, i]) => ((i as RequestInit | undefined)?.method ?? "GET") === method && String(u).includes("/api/statements") && (!part || String(u).includes(part)));
const choose = (file: File) => userEvent.upload(screen.getByLabelText(/choose statement file/i), file);
const dropOnPage = (files: File[]) => fireEvent.drop(document.body, { dataTransfer: { files, types: ["Files"] } });

describe("StatementUpload", () => {
  test("starts with a drop zone that states what is accepted, and sends nothing", () => {
    const spy = setup();
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("nd-greet");
    expect(screen.getByRole("heading", { name: /drop your nayapay statement here/i })).toBeInTheDocument();
    const accept = screen.getByRole("list", { name: /what we accept/i });
    expect(within(accept).getByText(/csv from nayapay/i)).toBeInTheDocument();
    expect(within(accept).getByText(/up to 5 mb/i)).toBeInTheDocument();
    expect(spy.mock.calls.filter(([u]) => String(u).includes("/api/statements"))).toHaveLength(0);
  });

  test("the header keeps the primary action to log a single transaction, and the guide has no second link to it", () => {
    setup();
    const link = screen.getByRole("link", { name: "Log a single transaction" });
    expect(link).toHaveAttribute("href", "/log-transaction");
    expect(link).toHaveClass("nd-btn", "is-primary");
    expect(document.querySelector(".nd-head .nd-acts")).toContainElement(link);
    expect(screen.queryByRole("link", { name: /instead/i })).toBeNull();
  });

  test("opens with the same greeting line as the other pages: an invitation when no statement was ever added", async () => {
    setup();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveClass("nd-greet");
    await waitFor(() => expect(h1).toHaveTextContent(/^(Good (morning|afternoon|evening|night)\.|Still up\?) Drop a NayaPay statement to fill in what the emails missed\./));
  });

  test("the greeting line counts what statements added and when the latest purchase was, from the loaded transactions", async () => {
    setup({ history: [stmtTx(1, "2026-11-28"), stmtTx(2, "2026-11-20"), stmtTx(3, "2026-11-30", { deletedAt: "2026-12-01" }), stmtTx(4, "2026-11-29", { source: "gmail_email" })] });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Statements have added 2 purchases, the latest from 28 Nov."));
  });

  test("choosing a file runs a dry run and shows the outcome sentence, four counts and the rows", async () => {
    const spy = setup();
    await choose(csv());
    expect(await screen.findByRole("button", { name: /add 2 transactions/i })).toBeInTheDocument();
    expect(calls(spy, "POST", "dryRun=1")).toHaveLength(1);
    expect(calls(spy, "POST").filter(([u]) => !String(u).includes("dryRun"))).toHaveLength(0); // nothing added yet
    const say = document.querySelector(".nd-say")!;
    expect(say).toHaveTextContent("This file adds 1 new transaction · 1 was already captured from emails · 1 already added · 1 can't be read");
    const counts = screen.getByRole("group", { name: /what is in this file/i });
    expect(within(counts).getByRole("button", { name: /^new/i })).toHaveTextContent("1");
    expect(within(counts).getByRole("button", { name: /already from email/i })).toHaveTextContent("1");
    expect(within(counts).getByRole("button", { name: /already added/i })).toHaveTextContent("1");
    expect(within(counts).getByRole("button", { name: /problems/i })).toHaveTextContent("1");
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText(/Rs\. 3,100/)).toBeInTheDocument();
  });

  test("dropping a file anywhere on the page works, and more than one file says so", async () => {
    setup();
    dropOnPage([csv("one.csv"), csv("two.csv")]);
    expect(await screen.findByRole("button", { name: /add 2 transactions/i })).toBeInTheDocument();
    expect(screen.getByText("one.csv")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("One file at a time. Using one.csv.");
  });

  test("the counts filter the rows, and a problem row says why in plain words", async () => {
    setup();
    await choose(csv());
    await screen.findByRole("button", { name: /add 2 transactions/i });
    await userEvent.click(screen.getByRole("button", { name: /problems/i }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/isn't a number we can read/i)).toBeInTheDocument();
    expect(screen.getByText("Row 4 of the file")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /already from email/i }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/same as the nayapay email for foodpanda/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /already from email/i })); // pressing again clears the filter
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  test("Add sends the real upload, then shows honest counts, a toast with Undo and a link to Dedup Review", async () => {
    const spy = setup();
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    const done = await screen.findByRole("status", { name: /upload finished/i });
    expect(calls(spy, "POST").filter(([u]) => !String(u).includes("dryRun"))).toHaveLength(1);
    expect(within(done).getByRole("heading", { name: "Added 2 transactions" })).toBeInTheDocument();
    expect(within(done).getByText(/1 line matches an email/i)).toBeInTheDocument();
    expect(within(done).getByRole("link", { name: /review 1 match/i })).toHaveAttribute("href", "/dedup-review");
    expect(within(done).getByRole("link", { name: /see them in transactions/i })).toHaveAttribute("href", "/transactions");
    expect(toast).toHaveBeenCalledWith("Added 2 transactions from statement.csv", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
  });

  test("Undo this upload calls DELETE with the file reference and returns to the preview", async () => {
    const spy = setup();
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    await userEvent.click(await screen.findByRole("button", { name: /undo this upload/i }));
    await waitFor(() => expect(calls(spy, "DELETE")).toHaveLength(1));
    expect(String(calls(spy, "DELETE")[0][0])).toContain(`/statements/${REF}`);
    expect(await screen.findByRole("button", { name: /add 2 transactions/i })).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("Undone. Nothing from statement.csv is in NayaSpend.", expect.anything());
  });

  test("the toast's Undo does the same", async () => {
    const spy = setup();
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    await screen.findByRole("status", { name: /upload finished/i });
    const opts = vi.mocked(toast).mock.calls.find(([m]) => String(m).startsWith("Added"))![1] as unknown as { action: { onClick: () => void } };
    opts.action.onClick();
    await waitFor(() => expect(calls(spy, "DELETE")).toHaveLength(1));
  });

  test("an undo that leaves changed rows behind says how many stayed", async () => {
    setup({ del: () => jsonResponse({ fileRef: REF, removed: 1, kept: 2, pairsReset: 0 }) });
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    await userEvent.click(await screen.findByRole("button", { name: /undo this upload/i }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Removed 1 transaction. 2 rows you have already changed stay.", expect.anything()));
  });

  test("a failed undo says so and stays on the result", async () => {
    setup({ del: () => jsonResponse({ error: { code: "internal_error", message: "Something broke on our side." } }, 500) });
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    await userEvent.click(await screen.findByRole("button", { name: /undo this upload/i }));
    await waitFor(() => expect(showError).toHaveBeenCalled());
    expect(screen.getByRole("heading", { name: "Added 2 transactions" })).toBeInTheDocument();
  });

  test.each([
    ["a wrong type", () => new File(["x"], "statement.pdf", { type: "application/pdf" }), /that isn't a csv file/i],
    ["an empty file", () => new File([""], "empty.csv", { type: "text/csv" }), /this file is empty/i],
    ["a file over 5 MB", () => { const f = new File(["x"], "big.csv", { type: "text/csv" }); Object.defineProperty(f, "size", { value: 6 * 1024 * 1024 }); return f; }, /this file is too big/i],
    ["headings only", () => csv("headings.csv", "Date,Description,Amount\n"), /there are no transactions in this file/i],
    ["columns we can't read", () => csv("odd.csv", "Foo,Bar,Baz\n1,2,3\n"), /couldn't find the columns we need/i],
  ])("%s is explained in the browser before any request", async (_n, make, title) => {
    const spy = setup();
    await choose(make());
    expect(await screen.findByRole("alert")).toHaveTextContent(title);
    expect(spy.mock.calls.filter(([u]) => String(u).includes("/api/statements"))).toHaveLength(0);
    expect(screen.getByRole("button", { name: /choose a different file/i })).toBeInTheDocument();
  });

  test("the unreadable-columns message lists the headings the file has", async () => {
    setup();
    await choose(csv("odd.csv", "Foo,Bar,Baz\n1,2,3\n"));
    expect(await screen.findByRole("alert")).toHaveTextContent('"Foo", "Bar", "Baz"');
  });

  test("the same file again says nothing in it is new and cannot be added", async () => {
    setup({ dry: () => jsonResponse(preview({ outcome: "statement_all_duplicates", counts: { total: 4, added: 0, matched: 0, alreadyThere: 4, needsReview: 0 }, rows: rows.map((r) => ({ ...r, outcome: "already" })) })) });
    await choose(csv());
    expect(await screen.findByRole("button", { name: /nothing new to add/i })).toBeDisabled();
    expect(document.querySelector(".nd-say")).toHaveTextContent("You have already added this exact file. Nothing in it is new.");
    expect(screen.getAllByText(/already added this exact file/i).length).toBeGreaterThan(0);
  });

  test("an error from the dry run says nothing was added and Try again checks again", async () => {
    let fail = true;
    const spy = setup({ dry: () => (fail ? jsonResponse({ error: { code: "internal_error", message: "Something broke on our side." } }, 500) : jsonResponse(preview())) });
    await choose(csv());
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't check this file/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/nothing was added/i);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /add 2 transactions/i })).toBeInTheDocument();
    expect(calls(spy, "POST", "dryRun=1")).toHaveLength(2);
  });

  test("an error while adding offers Try again, and the second try goes through", async () => {
    let fail = true;
    const spy = setup({ add: () => (fail ? jsonResponse({ error: { code: "internal_error", message: "Something broke on our side." } }, 500) : jsonResponse(upload, 201)) });
    await choose(csv());
    await userEvent.click(await screen.findByRole("button", { name: /add 2 transactions/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/the upload didn't finish/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/never added twice/i);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Added 2 transactions" })).toBeInTheDocument();
    expect(calls(spy, "POST").filter(([u]) => !String(u).includes("dryRun"))).toHaveLength(2);
  });

  test("Choose a different file goes back to the drop zone", async () => {
    setup();
    await choose(csv());
    await userEvent.click((await screen.findAllByRole("button", { name: /choose a different file/i }))[0]);
    expect(screen.getByRole("heading", { name: /drop your nayapay statement here/i })).toBeInTheDocument();
  });

  test("only the first 60 rows show, with a button for more", async () => {
    const many = Array.from({ length: 75 }, (_, i) => ({ rowIndex: i, outcome: "new", date: "2026-11-26", vendor: `Shop ${i}`, amountCents: -1000 }));
    setup({ dry: () => jsonResponse(preview({ counts: { total: 75, added: 75, matched: 0, alreadyThere: 0, needsReview: 0 }, rows: many })) });
    await choose(csv());
    await screen.findByRole("button", { name: /add 75 transactions/i });
    expect(screen.getAllByRole("listitem")).toHaveLength(60);
    await userEvent.click(screen.getByRole("button", { name: /show 15 more of 15/i }));
    expect(screen.getAllByRole("listitem")).toHaveLength(75);
  });
});
