import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportNeedles, findHits } from "../scripts/leak-check";
import { makeSampleExport } from "../scripts/make-sample-export";
import { REPO_ROOT } from "../src/lib/export-dir";
import { listProjectZips } from "../src/lib/zip";
import { readZipEntries, readZipEntry } from "../src/lib/zip-reader";

let dir: string;
let exportDir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ac-leak-test-"));
  exportDir = makeSampleExport(join(dir, "export"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("leak-check on an export with zips only (nothing extracted)", () => {
  test("values that exist only inside project zips become needles", () => {
    expect(readdirSync(join(exportDir, "projects")).every((n) => n.endsWith(".zip"))).toBe(true);
    const needles = exportNeedles(exportDir, new Set());
    const z = listProjectZips(exportDir).zips[0]!;
    const entry = readZipEntries(z.zipPath).find((e) => e.name.endsWith("/tasks.json"))!;
    const names = (JSON.parse(new TextDecoder().decode(readZipEntry(z.zipPath, entry))) as { name: string }[]).map((t) => t.name.trim().toLowerCase()).filter((s) => s.length >= 10 && !/[<>]/.test(s));
    expect(names.length).toBeGreaterThan(0);
    for (const s of names) expect(needles.values.has(s)).toBe(true);
    expect(findHits("x.md", `notes: ${names[0]}`, needles, new Set())).toHaveLength(1);
    expect(readdirSync(join(exportDir, "projects")).every((n) => n.endsWith(".zip"))).toBe(true);
  });

  test("an unreadable project zip stops the check (exit 2), naming the project id only", () => {
    const ex = makeSampleExport(join(dir, "broken"));
    const z = listProjectZips(ex).zips[0]!;
    writeFileSync(z.zipPath, "invented, not a zip");
    const r = Bun.spawnSync(["bun", join(REPO_ROOT, "scripts/leak-check.ts"), "--export", ex], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain(`project ids: ${z.projectId} (not-a-zip)`);
  });
});
