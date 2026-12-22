import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyString, flagKey } from "../src/lib/classify";
import { EXPECTED_TOP_LEVEL_JSON, ExportDirError, exportKey, findExportDirs, recentExportDirs, resolveExportDir, uniqueDirs, validateExportDir } from "../src/lib/export-dir";
import { walk } from "../src/lib/walk";
import { collectNeedles, exportsToCheck, findHits } from "../scripts/leak-check";

/** A minimal complete export (empty files). */
function fakeExport(d: string): string {
  mkdirSync(join(d, "projects"), { recursive: true });
  mkdirSync(join(d, "upload"), { recursive: true });
  writeFileSync(join(d, "upload/files_index.json"), "[]");
  for (const f of EXPECTED_TOP_LEVEL_JSON) writeFileSync(join(d, f), "[]");
  return d;
}

describe("walk", () => {
  test("key paths use [] for arrays", () => {
    const paths: string[] = [];
    walk([{ id: 1, labels: [{ name: "Urgent" }], meta: null }], (v) => paths.push(`${v.path}:${v.type}`));
    expect(paths).toEqual([":array", "[]:object", "[].id:integer", "[].labels:array", "[].labels[]:object", "[].labels[].name:string", "[].meta:null"]);
  });
  test("keyMask replaces map keys", () => {
    const paths: string[] = [];
    walk({ byId: { "17": { x: 1 } } }, (v) => paths.push(v.path), { keyMask: (k) => (/^\d+$/.test(k) ? "<id>" : null) });
    expect(paths).toContain("byId.<id>.x");
  });
});

describe("classify", () => {
  test("string shapes", () => {
    expect(classifyString("2021-03-04")).toBe("iso-date");
    expect(classifyString("2021-03-04 10:11:12")).toBe("iso-datetime");
    expect(classifyString("jane.doe@example.com")).toBe("email");
    expect(classifyString("<p>Hello</p>")).toBe("html");
    expect(classifyString("0123456789abcdef0123456789abcdef")).toBe("hex-hash");
    expect(classifyString("Just some words")).toBe("text");
    expect(classifyString("")).toBe("empty");
  });
  test("key flags", () => {
    expect(flagKey("created_on")).toEqual([]);
    expect(flagKey("123")).toContain("numeric");
    expect(flagKey("jane@example.com")).toContain("email");
    expect(flagKey("Jane Doe")).toEqual(expect.arrayContaining(["whitespace", "uppercase"]));
    expect(flagKey("Müller")).toContain("non-ascii");
  });
});

describe("export dir", () => {
  test("validation names missing parts", () => {
    const d = mkdtempSync(join(tmpdir(), "ac-export-"));
    expect(validateExportDir(d).missing).toContain("projects/");
    mkdirSync(join(d, "projects"));
    mkdirSync(join(d, "upload"));
    writeFileSync(join(d, "upload/files_index.json"), "[]");
    for (const f of EXPECTED_TOP_LEVEL_JSON) writeFileSync(join(d, f), "[]");
    expect(validateExportDir(d)).toEqual({ ok: true, missing: [] });
  });
  test("resolve and key", () => {
    expect(resolveExportDir(["--export", "/tmp/x"], {})).toBe("/tmp/x");
    expect(resolveExportDir([], { AC_EXPORT_DIR: "/tmp/y" })).toBe("/tmp/y");
    expect(exportKey("/tmp/x")).toMatch(/^[0-9a-f]{12}$/);
    expect(exportKey("/tmp/x")).not.toBe(exportKey("/tmp/y"));
  });
  test("without --export: data/export, else the only export in data/, else an error for several", () => {
    const data = mkdtempSync(join(tmpdir(), "ac-data-"));
    expect(resolveExportDir([], {}, data)).toBe(join(data, "export")); // nothing there: the default, reported as missing later
    mkdirSync(join(data, "build"));
    mkdirSync(join(data, "incomplete"));
    writeFileSync(join(data, "incomplete/users.json"), "[]");
    const one = fakeExport(join(data, "invented-export-2026"));
    expect(findExportDirs(data)).toEqual([one]);
    expect(resolveExportDir([], {}, data)).toBe(one);
    fakeExport(join(data, "invented-export-2027"));
    expect(() => resolveExportDir([], {}, data)).toThrow(ExportDirError);
    expect(() => resolveExportDir([], {}, data)).toThrow("2 exports found in data/");
    expect(resolveExportDir(["--export", one], {}, data)).toBe(one);
    mkdirSync(join(data, "export"));
    expect(resolveExportDir([], {}, data)).toBe(join(data, "export")); // data/export always wins
  });
  test("recent list and duplicates", () => {
    const data = mkdtempSync(join(tmpdir(), "ac-data-"));
    expect(recentExportDirs(join(data, "build"))).toEqual([]);
    mkdirSync(join(data, "build"));
    writeFileSync(join(data, "build/recent.json"), JSON.stringify([{ key: "a", dir: "/somewhere/export" }, { dir: "relative" }, { dir: 5 }, null]));
    expect(recentExportDirs(join(data, "build"))).toEqual(["/somewhere/export"]);
    writeFileSync(join(data, "build/recent.json"), "not json");
    expect(recentExportDirs(join(data, "build"))).toEqual([]);
    const a = fakeExport(join(data, "a"));
    symlinkSync(a, join(data, "link"));
    expect(uniqueDirs([a, join(data, "link"), a])).toEqual([a]);
  });
});

describe("leak check: which exports", () => {
  test("every export in data/ plus the recent list; --export or AC_EXPORT_DIR only that one", () => {
    const data = mkdtempSync(join(tmpdir(), "ac-data-"));
    mkdirSync(join(data, "invented-incomplete"));
    expect(exportsToCheck([], {}, data)).toMatchObject({ error: expect.arrayContaining([expect.stringContaining("no complete export found")]) });
    const a = fakeExport(join(data, "invented-a"));
    const b = fakeExport(join(data, "invented-b"));
    const outside = fakeExport(join(mkdtempSync(join(tmpdir(), "ac-outside-")), "export"));
    mkdirSync(join(data, "build"));
    writeFileSync(join(data, "build/recent.json"), JSON.stringify([{ dir: outside }, { dir: a }, { dir: join(data, "gone") }]));
    expect(exportsToCheck([], {}, data)).toEqual({ dirs: [a, b, outside], skippedRecent: 1 });
    expect(exportsToCheck(["--export", b], {}, data)).toEqual({ dirs: [b], skippedRecent: 0 });
    expect(exportsToCheck([], { AC_EXPORT_DIR: outside }, data)).toEqual({ dirs: [outside], skippedRecent: 0 });
    const bad = exportsToCheck([], { AC_EXPORT_DIR: join(data, "invented-customer-name") }, data);
    expect(bad).toMatchObject({ error: [expect.stringContaining("the folder in AC_EXPORT_DIR does not exist"), "FAILED."] });
    expect(JSON.stringify(bad)).not.toContain("invented-customer-name");
  });

  test("skips only on a machine that never held an export", () => {
    const root = mkdtempSync(join(tmpdir(), "ac-clone-"));
    const data = join(root, "data");
    const skipped = { skip: expect.arrayContaining([expect.stringContaining("no export on this machine")]) };
    const failed = { error: expect.arrayContaining([expect.stringContaining("no complete export found")]) };
    expect(exportsToCheck([], {}, data)).toMatchObject(skipped); // no data/ at all
    mkdirSync(join(data, "build"), { recursive: true });
    writeFileSync(join(data, "build/recent.json"), JSON.stringify([{ dir: join(root, "sample-export") }]));
    expect(exportsToCheck([], {}, data)).toMatchObject(skipped); // only the (deleted) sample was ever opened
    writeFileSync(join(data, "build/recent.json"), JSON.stringify([{ dir: join(root, "invented-moved") }]));
    expect(exportsToCheck([], {}, data)).toMatchObject(failed); // a real export was opened and is gone
    writeFileSync(join(data, "build/recent.json"), "[]");
    mkdirSync(join(data, "invented-incomplete"));
    expect(exportsToCheck([], {}, data)).toMatchObject(failed); // something other than build/ in data/
    expect(exportsToCheck(["--export", join(root, "nope")], {}, data)).toMatchObject({ error: expect.anything() }); // explicit never skips
  });
});

describe("leak check", () => {
  const needles = collectNeedles(
    [
      { entity: "users", root: [{ first_name: "Zorbalina", email: "zorbalina@example-corp.test", class: "Member" }] },
      { entity: "tasks", root: [{ name: "Prepare the quarterly report", body: "short" }] },
    ],
    ["acme-widgets"],
    new Set(["prepare", "report"]),
  );
  test("finds whole values, emails, domains and identity tokens", () => {
    expect(findHits("a.md", "Contact Zorbalina today", needles, new Set()).map((h) => h.kind)).toEqual(["token"]);
    expect(findHits("a.md", "see example-corp.test", needles, new Set()).some((h) => h.kind === "value")).toBe(true);
    expect(findHits("a.md", "x\nPrepare the quarterly report", needles, new Set())[0]?.line).toBe(2);
  });
  test("ignores technical values, short values and dictionary words", () => {
    expect(findHits("a.md", "class Member, short, report", needles, new Set())).toEqual([]);
  });
});
