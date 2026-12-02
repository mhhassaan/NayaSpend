// Node-side unit test for scripts/seed-logos.mjs (run with vitest.unit.config.ts); wrangler and NayaPay are stubbed.
import { describe, expect, test, vi } from "vitest";
// @ts-expect-error plain .mjs script without types
import { idsFromD1Json, isValidLogoFileId, main, parseArgs } from "../scripts/seed-logos.mjs";

const GOOD = "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/abc123.png";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe("seed-logos script", () => {
  test("validates ids like the Worker does", () => {
    expect(isValidLogoFileId(GOOD)).toBe(true);
    for (const bad of ["UPLOAD_DIRECTORY/../x.png", "UPLOAD_DIRECTORY/A//b.png", "https://x/a.png", "UPLOAD_DIRECTORY/A/b.jpg", ""]) expect(isValidLogoFileId(bad)).toBe(false);
  });

  test("parses flags and rejects unknown ones", () => {
    expect(parseArgs(["--env", "dev", "--dry-run", "--limit", "3"])).toMatchObject({ env: "dev", dryRun: true, limit: 3 });
    expect(() => parseArgs(["--env", "staging"])).toThrow();
    expect(() => parseArgs(["--bogus"])).toThrow();
  });

  test("reads ids from wrangler's d1 json output", () => {
    const out = `⛅️ wrangler\n[{"results":[{"logo_file_id":"${GOOD}"},{"logo_file_id":null}],"success":true}]`;
    expect(idsFromD1Json(out)).toEqual([GOOD]);
  });

  test("dry run lists work without downloading or uploading", async () => {
    const download = vi.fn(); const upload = vi.fn(); const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const s = await main(["--dry-run"], { listIds: async () => new Set([GOOD, "UPLOAD_DIRECTORY/BANKICONS/HAVE.png", "bad/../id.png"]), inBucket: async (_t: unknown, id: string) => id.includes("HAVE"), download, upload, delayMs: 0 });
    log.mockRestore();
    expect(s).toMatchObject({ listed: 3, invalid: 1, alreadyThere: 1, wouldUpload: 1, uploaded: 0, failed: 0 });
    expect(download).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled();
  });

  test("uploads the missing ones and counts failures by reason", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const upload = vi.fn(async () => undefined);
    const s = await main([], {
      listIds: async () => new Set([GOOD, "UPLOAD_DIRECTORY/BANKICONS/NOPE.png"]), inBucket: async () => false, upload, delayMs: 0,
      download: async (id: string) => { if (id.includes("NOPE")) throw new Error("upstream 403"); return PNG; },
    });
    log.mockRestore();
    expect(s).toMatchObject({ uploaded: 1, failed: 1, reasons: { "upstream 403": 1 } });
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
