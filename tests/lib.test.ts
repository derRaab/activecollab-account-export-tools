import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyString, flagKey } from "../scripts/lib/classify";
import { EXPECTED_TOP_LEVEL_JSON, exportKey, resolveExportDir, validateExportDir } from "../scripts/lib/export-dir";
import { walk } from "../scripts/lib/walk";
import { collectNeedles, findHits } from "../scripts/leak-check";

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
