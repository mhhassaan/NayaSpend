import { describe, expect, test, vi } from "vitest";
import { MAX_VARIABLES, RESERVED_KEYS, buildPayload, placeholdersIn, validateTemplate } from "../src/emails/templatePayload";
import { syncTemplates } from "../src/emails/syncTemplates";
import { TEMPLATES } from "../src/emails/templates";
import { TEXT_SOURCES } from "../src/emails/textSources";
import billHtml from "../src/emails/templates/bill-reminder.html";
import budgetHtml from "../src/emails/templates/budget-alert.html";
import ownerHtml from "../src/emails/templates/capture-problem-owner.html";
import userHtml from "../src/emails/templates/capture-problem-user.html";
import recoveredOwnerHtml from "../src/emails/templates/capture-recovered-owner.html";
import recoveredUserHtml from "../src/emails/templates/capture-recovered-user.html";

const HTML: Record<string, string> = {
  "bill-reminder": billHtml, "budget-alert": budgetHtml, "capture-problem-owner": ownerHtml,
  "capture-problem-user": userHtml, "capture-recovered-owner": recoveredOwnerHtml, "capture-recovered-user": recoveredUserHtml,
};
const sources = async (alias: string) => ({ html: HTML[alias], text: TEXT_SOURCES[alias] });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe("template manifest", () => {
  test("covers the six aliases the plan names", () => {
    expect(TEMPLATES.map(template => template.alias).sort()).toEqual(["bill-reminder", "budget-alert", "capture-problem-owner", "capture-problem-user", "capture-recovered-owner", "capture-recovered-user"]);
  });

  test.each(TEMPLATES.map(template => [template.alias, template] as const))("%s: valid keys, <= 50 variables, no reserved names, html and variables agree", (alias, def) => {
    expect(def.variables.length).toBeLessThanOrEqual(MAX_VARIABLES);
    for (const variable of def.variables) {
      expect(variable.key).toMatch(/^[A-Za-z0-9_]{1,50}$/);
      expect(RESERVED_KEYS).not.toContain(variable.key);
    }
    expect(validateTemplate(def, HTML[alias], TEXT_SOURCES[alias])).toEqual([]);
    const declared = def.variables.map(variable => variable.key).sort();
    expect(placeholdersIn(HTML[alias]).sort()).toEqual(declared);
  });

  test("every template has the logo, one button, the settings footer link and no dark-mode media query", () => {
    for (const html of Object.values(HTML)) {
      expect(html).toContain('<meta name="color-scheme" content="light">');
      expect(html).not.toContain("prefers-color-scheme");
      expect(html).toContain("{{{APP_URL}}}/email/nayaspend-logo.png");
      expect(html).toContain("{{{APP_URL}}}/account");
      expect(html.match(/bgcolor="#ff5018"/g)).toHaveLength(1);
    }
  });

  test("validateTemplate catches undeclared, unused, reserved and malformed variables", () => {
    const def = { alias: "x", name: "X", subject: "s {{{SUBJ}}}", variables: [{ key: "FIRST_NAME", type: "string" as const }, { key: "bad-key", type: "string" as const }, { key: "UNUSED", type: "string" as const }] };
    const problems = validateTemplate(def, "<p>{{{MISSING}}} {{{FIRST_NAME}}} {{{bad-key}}}</p>", "{{{ALSO_MISSING}}}").join("\n");
    expect(problems).toContain("reserved variable key FIRST_NAME");
    expect(problems).toContain("invalid variable key bad-key");
    expect(problems).toContain("html uses undeclared variable MISSING");
    expect(problems).toContain("text uses undeclared variable ALSO_MISSING");
    expect(problems).toContain("subject uses undeclared variable SUBJ");
    expect(problems).toContain("variable UNUSED is declared but never used");
  });
});

describe("sync script", () => {
  test("--dry-run validates every template and never calls the API", async () => {
    const fetchImpl = vi.fn();
    const lines: string[] = [];
    const { failed, results } = await syncTemplates({ templates: TEMPLATES, sources, dryRun: true, fetchImpl: asFetch(fetchImpl), log: line => lines.push(line), sleep: async () => {} });
    expect(failed).toBe(false);
    expect(results).toHaveLength(6);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(lines.at(-1)).toContain("Dry run OK");
  });

  test("buildPayload carries name, alias, subject, html, text and typed variables", () => {
    const def = TEMPLATES.find(template => template.alias === "budget-alert")!;
    const payload = buildPayload(def, HTML["budget-alert"], TEXT_SOURCES["budget-alert"]);
    expect(payload).toMatchObject({ name: "Budget alert", alias: "budget-alert", subject: "Budget alert: {{{CATEGORY}}} at {{{THRESHOLD}}}% of limit" });
    expect(payload.variables).toContainEqual({ key: "THRESHOLD", type: "number", fallback_value: 80 });
  });

  test("creates missing templates, updates existing ones, always publishes, and never logs the key", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace("https://api.resend.com", "");
      calls.push(`${init.method} ${path}`);
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-test-key");
      if (init.method === "GET") return new Response("{}", { status: path.endsWith("budget-alert") ? 200 : 404 });
      return new Response(JSON.stringify({ id: `id-${path}` }), { status: 200 });
    });
    const lines: string[] = [];

    const { failed } = await syncTemplates({
      apiKey: "secret-test-key", templates: TEMPLATES.filter(t => ["budget-alert", "bill-reminder"].includes(t.alias)), sources,
      fetchImpl: asFetch(fetchImpl), log: line => lines.push(line), sleep: async () => {},
    });

    expect(failed).toBe(false);
    expect(calls).toEqual([
      "GET /templates/budget-alert", "PATCH /templates/budget-alert", "POST /templates/budget-alert/publish",
      "GET /templates/bill-reminder", "POST /templates", "POST /templates/bill-reminder/publish",
    ]);
    expect(lines.join("\n")).toContain("(updated, published)");
    expect(lines.join("\n")).toContain("(created, published)");
    expect(lines.join("\n")).not.toContain("secret-test-key");
  });

  test("a failed create is reported without leaking the key and marks the run failed", async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => init.method === "GET" ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ message: "bad variable" }), { status: 422 }));
    const lines: string[] = [];
    const { failed } = await syncTemplates({ apiKey: "secret-test-key", templates: [TEMPLATES[0]], sources, fetchImpl: asFetch(fetchImpl), log: line => lines.push(line), sleep: async () => {} });
    expect(failed).toBe(true);
    expect(lines.join("\n")).toContain("create failed (HTTP 422: bad variable)");
    expect(lines.join("\n")).not.toContain("secret-test-key");
  });
});
