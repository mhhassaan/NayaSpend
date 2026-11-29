// Creates or updates every Resend template in src/emails/templates.ts and publishes it.
//
//   RESEND_API_KEY=... npm run email:templates            create/update + publish
//   npm run email:templates -- --dry-run                  validate and list, call nothing
//
// RESEND_API_KEY is read from the environment only and is never printed or written anywhere.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { TEMPLATES } from "../src/emails/templates.ts";
import { syncTemplates } from "../src/emails/syncTemplates.ts";

const SOURCE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "emails", "templates");

const sources = async alias => ({
  html: await readFile(path.join(SOURCE_DIR, `${alias}.html`), "utf8"),
  text: await readFile(path.join(SOURCE_DIR, `${alias}.txt`), "utf8"),
});

const dryRun = process.argv.includes("--dry-run");
const apiKey = process.env.RESEND_API_KEY?.trim();
if (!dryRun && !apiKey) {
  console.error("RESEND_API_KEY is not set in the environment. Set it for this command only; do not put it in a file in the repo.");
  process.exit(1);
}
const { failed } = await syncTemplates({ apiKey, templates: TEMPLATES, sources, dryRun });
process.exit(failed ? 1 : 0);
