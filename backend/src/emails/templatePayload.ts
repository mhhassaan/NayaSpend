// Pure helpers for building and checking the payloads sent to Resend's Templates API.
// No imports from the Worker runtime and only erasable TypeScript, so both
// scripts/sync-email-templates.mjs (plain Node) and the tests can load it.
import type { TemplateDef } from "./templates";

/** Names Resend reserves for its own contact/unsubscribe variables. */
export const RESERVED_KEYS = ["FIRST_NAME", "LAST_NAME", "EMAIL", "UNSUBSCRIBE_URL", "RESEND_UNSUBSCRIBE_URL", "contact", "this"];
export const MAX_VARIABLES = 50;
const KEY_PATTERN = /^[A-Za-z0-9_]{1,50}$/;

/** Every distinct {{{KEY}}} placeholder in a source string. */
export function placeholdersIn(source: string): string[] {
  return [...new Set([...source.matchAll(/\{\{\{\s*([^{}\s]+)\s*\}\}\}/g)].map(match => match[1]))];
}

/** Returns a list of problems; empty means the template is safe to send to Resend. */
export function validateTemplate(def: TemplateDef, html: string, text: string): string[] {
  const problems: string[] = [];
  const keys = def.variables.map(variable => variable.key);
  if (keys.length > MAX_VARIABLES) problems.push(`more than ${MAX_VARIABLES} variables`);
  if (new Set(keys).size !== keys.length) problems.push("duplicate variable keys");
  for (const variable of def.variables) {
    if (!KEY_PATTERN.test(variable.key)) problems.push(`invalid variable key ${variable.key}`);
    if (RESERVED_KEYS.includes(variable.key)) problems.push(`reserved variable key ${variable.key}`);
    if (variable.fallback_value !== undefined && typeof variable.fallback_value !== variable.type) problems.push(`fallback of ${variable.key} is not a ${variable.type}`);
  }
  const declared = new Set(keys);
  const inHtml = placeholdersIn(html);
  for (const [where, found] of [["html", inHtml], ["text", placeholdersIn(text)], ["subject", placeholdersIn(def.subject)]] as const) {
    for (const key of found) if (!declared.has(key)) problems.push(`${where} uses undeclared variable ${key}`);
  }
  for (const key of keys) if (!inHtml.includes(key)) problems.push(`variable ${key} is declared but never used in the html`);
  if (!/^[a-z0-9-]+$/.test(def.alias)) problems.push(`invalid alias ${def.alias}`);
  if (!html.trim()) problems.push("empty html");
  return problems;
}

/** Body for POST /templates (create) and PATCH /templates/{alias} (update). */
export function buildPayload(def: TemplateDef, html: string, text: string) {
  return { name: def.name, alias: def.alias, subject: def.subject, html, text, variables: def.variables };
}
