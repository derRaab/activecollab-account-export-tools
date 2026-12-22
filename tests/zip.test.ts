import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findInnerFolder, isUnsafeMemberPath, listProjectZips, parseInnerFolder, parseZipName, PROJECT_JSON_FILES, unzipProject, validateMembers } from "../scripts/lib/zip";

const inner = "7-project-42-for-member-9";
const members = [`${inner}/`, ...PROJECT_JSON_FILES.map((f) => `${inner}/${f}`)];

describe("zip names", () => {
  test("project id is the trailing number", () => {
    expect(parseZipName("sample-project-42.zip")).toBe(42);
    expect(parseZipName("2024-zorblax-quux-3-1017.zip")).toBe(1017);
    expect(parseZipName("no-id.zip")).toBeNull();
  });
  test("inner folder", () => {
    expect(parseInnerFolder(`${inner}/`)).toEqual({ userId: 7, projectId: 42, memberId: 9 });
    expect(parseInnerFolder("project-42")).toBeNull();
  });
});

describe("member validation", () => {
  test("valid zip", () => expect(validateMembers(members, 42).problems).toEqual([]));
  test("id mismatch", () => expect(validateMembers(members, 43).problems).toContain("project-id-mismatch"));
  test("missing and unexpected members", () => {
    const p = validateMembers([...members.filter((m) => !m.endsWith("tasks.json")), `${inner}/extra.json`], 42).problems;
    expect(p).toContain("missing-member");
    expect(p).toContain("unexpected-member");
  });
  test("zip-slip paths are rejected", () => {
    expect(isUnsafeMemberPath("../evil.json")).toBe(true);
    expect(isUnsafeMemberPath(`${inner}/../../evil.json`)).toBe(true);
    expect(isUnsafeMemberPath("/etc/passwd")).toBe(true);
    expect(isUnsafeMemberPath("C:\\evil")).toBe(true);
    expect(isUnsafeMemberPath(`${inner}/tasks.json`)).toBe(false);
    expect(validateMembers([...members, "../evil.json"], 42).problems).toContain("unsafe-path");
  });
});

describe("unzipProject", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ac-zip-test-"));
    const src = join(dir, "src", inner);
    mkdirSync(src, { recursive: true });
    for (const f of PROJECT_JSON_FILES) writeFileSync(join(src, f), "[]");
    mkdirSync(join(dir, "export/projects"), { recursive: true });
    const r = Bun.spawnSync(["zip", "-qr", join(dir, "export/projects/sample-project-42.zip"), inner], { cwd: join(dir, "src") });
    if (r.exitCode !== 0) throw new Error("zip not available");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("extracts next to the zip, then skips without overwriting", () => {
    const { zips } = listProjectZips(join(dir, "export"));
    expect(zips).toHaveLength(1);
    const z = zips[0]!;
    expect(z.folderPath.endsWith("sample-project-42")).toBe(true);
    expect(unzipProject(z).outcome).toBe("unzipped");
    const found = findInnerFolder(z.folderPath);
    expect(found?.inner.projectId).toBe(42);
    for (const f of PROJECT_JSON_FILES) expect(existsSync(join(found!.path, f))).toBe(true);
    // Mark the folder: a second run must not touch it.
    writeFileSync(join(z.folderPath, "marker"), "x");
    expect(unzipProject(z).outcome).toBe("skipped");
    expect(existsSync(join(z.folderPath, "marker"))).toBe(true);
    expect(readdirSync(join(dir, "export/projects")).some((n) => n.endsWith(".partial"))).toBe(false);
  });
});
