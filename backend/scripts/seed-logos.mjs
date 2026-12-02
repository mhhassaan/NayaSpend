// Copies NayaPay's public merchant logos into the R2 logo store (see DEPLOYMENT.md, "R2 logo store").
// Runs on a developer PC, because NayaPay refuses requests from Cloudflare Workers.
//
//   npm run logos:seed -- --dry-run            # what would happen (prod)
//   npm run logos:seed -- --env dev --limit 5
//   npm run logos:seed                         # prod, for real
//   flags: --env dev|prod  --dry-run  --limit N  --force (re-upload ids already in the bucket)
//
// Needs `npx wrangler login` once. Logo ids are public asset paths, so printing them is fine;
// nothing personal is read (only DISTINCT logo_file_id values) or printed.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

// Same rule as isValidLogoFileId in src/adapters/nayapayLogo.ts.
const LOGO_FILE_ID = /^UPLOAD_DIRECTORY\/[A-Z0-9_/]+\/[A-Za-z0-9_.-]+\.png$/;
export function isValidLogoFileId(value) {
  return typeof value === "string" && value.length <= 200 && LOGO_FILE_ID.test(value) && !value.includes("..") && !value.includes("//");
}

export const MAX_LOGO_BYTES = 200 * 1024;
const TARGETS = {
  prod: { bucket: "nayaspend-logos", db: "nayaspend", envArgs: [] },
  dev: { bucket: "nayaspend-logos-dev", db: "nayaspend-dev", envArgs: ["--env", "dev"] },
};

export function parseArgs(argv) {
  const opts = { env: "prod", dryRun: false, force: false, limit: Infinity };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--force") opts.force = true;
    else if (a === "--env") opts.env = argv[++i];
    else if (a === "--limit") opts.limit = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!TARGETS[opts.env]) throw new Error("--env must be dev or prod");
  if (!(opts.limit > 0)) throw new Error("--limit must be a positive number");
  return opts;
}

/** Pulls the id column out of `wrangler d1 execute --json` output (an array of result sets). */
export function idsFromD1Json(text) {
  const start = text.indexOf("[");
  const parsed = JSON.parse(start >= 0 ? text.slice(start) : text);
  const rows = (Array.isArray(parsed) ? parsed : [parsed]).flatMap((set) => set.results ?? []);
  return rows.map((r) => r.logo_file_id).filter((v) => typeof v === "string" && v !== "");
}

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
async function wrangler(args) {
  // shell is needed to launch npx.cmd on Windows; every argument here is a fixed flag or a validated id/path.
  return run(npx, ["wrangler", ...args], { shell: process.platform === "win32", maxBuffer: 16 * 1024 * 1024, windowsHide: true });
}

// wrangler 3 talks to the real bucket by default; wrangler 4 is local unless --remote is given.
let remoteFlag;
async function remote() {
  if (remoteFlag) return remoteFlag;
  const { stdout } = await wrangler(["--version"]);
  const major = Number((stdout.match(/(\d+)\.\d+\.\d+/) ?? [])[1]);
  remoteFlag = major >= 4 ? ["--remote"] : [];
  return remoteFlag;
}

async function listIds(target) {
  const out = new Set();
  const sql = "SELECT DISTINCT logo_file_id FROM transactions WHERE logo_file_id IS NOT NULL AND logo_file_id <> ''";
  const { stdout } = await wrangler(["d1", "execute", target.db, ...target.envArgs, "--remote", "--json", "--command", process.platform === "win32" ? `"${sql}"` : sql]);
  for (const id of idsFromD1Json(stdout)) out.add(id);
  // `wrangler r2 object` cannot list objects, so missing/ markers are not read; every id the app
  // asks for comes from transactions.logo_file_id anyway.
  return out;
}

async function inBucket(target, id, tmp) {
  try {
    await wrangler(["r2", "object", "get", `${target.bucket}/${id}`, ...target.envArgs, ...(await remote()), "--file", tmp]);
    return true;
  } catch { return false; }
}

async function download(id) {
  const url = `https://attachment.nayapay.com/fileUploader/get-view?fileId=${encodeURIComponent(id).replace(/%2F/g, "/")}`;
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "image/png") throw new Error(`type ${type ?? "none"}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) throw new Error(`size ${bytes.length}`);
  return bytes;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function main(argv = process.argv.slice(2), deps = {}) {
  const opts = parseArgs(argv);
  const target = TARGETS[opts.env];
  const list = deps.listIds ?? listIds;
  const exists = deps.inBucket ?? inBucket;
  const fetchLogo = deps.download ?? download;
  const upload = deps.upload ?? (async (id, file) => wrangler(["r2", "object", "put", `${target.bucket}/${id}`, ...target.envArgs, ...(await remote()), "--file", file, "--content-type", "image/png"]));
  const delay = deps.delayMs ?? 400;

  const summary = { listed: 0, invalid: 0, alreadyThere: 0, wouldUpload: 0, uploaded: 0, failed: 0, reasons: {} };
  const fail = (reason) => { summary.failed++; summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1; };

  const all = [...(await list(target))];
  summary.listed = all.length;
  const valid = all.filter((id) => (isValidLogoFileId(id) ? true : (summary.invalid++, false)));
  const dir = await mkdtemp(join(tmpdir(), "nayaspend-logos-"));
  try {
    let n = 0;
    let seq = 0;
    const todo = [];
    for (const id of valid) {
      if (todo.length >= opts.limit) break;
      if (!opts.force && await exists(target, id, join(dir, `probe-${n++}.bin`))) { summary.alreadyThere++; continue; }
      todo.push(id);
    }
    console.log(`${opts.dryRun ? "[dry-run] " : ""}${opts.env}: ${summary.listed} listed, ${summary.alreadyThere} already in ${target.bucket}, ${todo.length} to upload`);
    if (opts.dryRun) {
      for (const id of todo) console.log(`  would upload ${id}`);
      summary.wouldUpload = todo.length;
    } else {
      const queue = [...todo];
      const worker = async (w) => {
        for (let id; (id = queue.shift()); ) {
          const file = join(dir, `${w}-${seq++}.png`);
          try {
            await writeFile(file, await fetchLogo(id));
            await upload(id, file);
            summary.uploaded++;
          } catch (err) {
            fail(err instanceof Error ? err.message.split("\n")[0].slice(0, 80) : "error");
          } finally { await rm(file, { force: true }); }
          await sleep(delay);
        }
      };
      await Promise.all([worker(0), worker(1)]);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }

  console.log(JSON.stringify(summary));
  return summary;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((s) => { process.exitCode = s.failed > 0 ? 1 : 0; }, (err) => { console.error(err instanceof Error ? err.message : String(err)); process.exitCode = 1; });
}
