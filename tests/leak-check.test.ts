import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

  const leakCheck = (args: string[], env: Record<string, string> = {}) =>
    Bun.spawnSync(["bun", join(REPO_ROOT, "scripts/leak-check.ts"), ...args], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "", ...env } });

  test("without a complete export the check fails (exit 2) instead of skipping, without printing the path", () => {
    const missing = leakCheck(["--export", join(dir, "invented-customer-name")]);
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr.toString()).toContain("the folder given by --export does not exist");
    const partial = join(dir, "partial");
    mkdirSync(join(partial, "projects"), { recursive: true });
    writeFileSync(join(partial, "users.json"), "[]");
    const viaEnv = leakCheck([], { AC_EXPORT_DIR: partial });
    expect(viaEnv.exitCode).toBe(2);
    expect(viaEnv.stderr.toString()).toContain("the folder in AC_EXPORT_DIR is not a complete export (missing:");
    expect(viaEnv.stderr.toString()).toContain("upload/");
    for (const r of [missing, viaEnv]) expect(`${r.stdout}${r.stderr}`).not.toContain("invented-customer-name");
    expect(`${viaEnv.stdout}${viaEnv.stderr}`).not.toContain(dir);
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
