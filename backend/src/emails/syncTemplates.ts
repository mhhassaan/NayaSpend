// The Resend template sync, free of Node imports so tests can drive it with a mocked fetch.
// scripts/sync-email-templates.mjs supplies the file reading and the real API key.
import { buildPayload, validateTemplate } from "./templatePayload.ts";
import type { TemplateDef } from "./templates";

const API = "https://api.resend.com";
// Resend allows about 2 requests per second per team.
const SPACING_MS = 600;

type Sources = (alias: string) => Promise<{ html: string; text: string }>;
export type SyncOptions = {
  apiKey?: string;
  templates: TemplateDef[];
  sources: Sources;
  fetchImpl?: typeof fetch;
  dryRun?: boolean;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<unknown>;
};

/** A Resend error body reduced to its message; never anything from the request. */
async function describeFailure(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.slice(0, 300) : "no message";
  return `HTTP ${response.status}: ${message}`;
}

export async function syncTemplates({ apiKey, templates, sources, fetchImpl = fetch, dryRun = false, log = console.log, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }: SyncOptions) {
  const results: { alias: string; id?: string; action: string }[] = [];
  let failed = false;

  const call = async (method: string, url: string, body?: unknown): Promise<Response> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await sleep(SPACING_MS);
      const response = await fetchImpl(`${API}${url}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status !== 429) return response;
      await sleep(1500 * (attempt + 1));
    }
    throw new Error(`${method} ${url} kept hitting the rate limit`);
  };

  for (const def of templates) {
    const { html, text } = await sources(def.alias);
    const problems = validateTemplate(def, html, text);
    if (problems.length) {
      failed = true;
      log(`${def.alias}: INVALID - ${problems.join("; ")}`);
      continue;
    }
    const payload = buildPayload(def, html, text);
    if (dryRun) {
      log(`${def.alias}: would create/update and publish (${def.variables.length} variables, html ${html.length} chars, subject "${def.subject}")`);
      results.push({ alias: def.alias, action: "dry-run" });
      continue;
    }

    const alias = encodeURIComponent(def.alias);
    const existing = await call("GET", `/templates/${alias}`);
    let id: string | undefined;
    let action: string;
    if (existing.ok) {
      id = ((await existing.json().catch(() => ({}))) as { id?: string }).id;
      const { alias: _alias, ...patch } = payload;
      const update = await call("PATCH", `/templates/${alias}`, patch);
      if (!update.ok) { failed = true; log(`${def.alias}: update failed (${await describeFailure(update)})`); continue; }
      action = "updated";
    } else if (existing.status === 404) {
      const create = await call("POST", "/templates", payload);
      if (!create.ok) { failed = true; log(`${def.alias}: create failed (${await describeFailure(create)})`); continue; }
      id = ((await create.json().catch(() => ({}))) as { id?: string }).id;
      action = "created";
    } else {
      failed = true;
      log(`${def.alias}: lookup failed (${await describeFailure(existing)})`);
      continue;
    }

    // Whether a PATCH needs re-publishing is undocumented, so always publish.
    const publish = await call("POST", `/templates/${alias}/publish`);
    if (!publish.ok) { failed = true; log(`${def.alias}: ${action} but publish failed (${await describeFailure(publish)})`); continue; }
    results.push({ alias: def.alias, id, action });
    log(`${def.alias} -> ${id ?? "(id not returned)"} (${action}, published)`);
  }

  log(failed ? "Finished with problems; see above." : dryRun ? "Dry run OK: every template is valid." : `Done: ${results.length} templates published.`);
  return { results, failed };
}
