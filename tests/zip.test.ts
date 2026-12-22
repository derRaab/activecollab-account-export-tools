import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSources, ProjectZipError, readSource } from "../src/lib/sources";
import { checkProjectZips, isUnsafeMemberPath, listProjectZips, openProjectZip, parseInnerFolder, parseZipName, PROJECT_JSON_FILES, validateMembers } from "../src/lib/zip";
import { readZipEntries, readZipEntry, ZipError } from "../src/lib/zip-reader";
import { makeZip, type WriteEntry } from "./zip-writer";

const inner = "7-project-42-for-member-9";
const members = [`${inner}/`, ...PROJECT_JSON_FILES.map((f) => `${inner}/${f}`)];
const projectEntries = (folder = inner): WriteEntry[] => [{ name: `${folder}/`, method: 0 }, ...PROJECT_JSON_FILES.map((f) => ({ name: `${folder}/${f}`, data: JSON.stringify([{ id: 1, file: f }]) }))];

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ac-zip-test-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
const writeZip = (buf: Buffer) => {
  const p = join(dir, `z${++n}.zip`);
  writeFileSync(p, buf);
  return p;
};
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ZipError ? e.code : `other: ${String(e)}`;
  }
  return "no error";
};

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

describe("zip reader", () => {
  test("reads stored and deflated members, with an archive comment", () => {
    const big = "invented text ".repeat(5000);
    const p = writeZip(makeZip([{ name: "a.json", data: "[1]", method: 0 }, { name: "b.json", data: big, method: 8 }, { name: "empty.json", data: "", method: 8 }], { comment: "invented comment" }));
    const entries = readZipEntries(p);
    expect(entries.map((e) => [e.name, e.method])).toEqual([["a.json", 0], ["b.json", 8], ["empty.json", 8]]);
    expect(entries[1]!.compressedSize).toBeLessThan(entries[1]!.size);
    const text = (i: number) => new TextDecoder().decode(readZipEntry(p, entries[i]!));
    expect(text(0)).toBe("[1]");
    expect(text(1)).toBe(big);
    expect(text(2)).toBe("");
  });
  test("reads zips written by the system zip tool (the sample export's)", () => {
    const src = join(dir, "sys");
    mkdirSync(join(src, "d"), { recursive: true });
    writeFileSync(join(src, "d", "x.json"), JSON.stringify({ invented: "x".repeat(2000) }));
    const p = join(dir, "sys.zip");
    if (Bun.spawnSync(["zip", "-qrX", p, "d"], { cwd: src }).exitCode !== 0) throw new Error("zip not available");
    const e = readZipEntries(p).find((x) => x.name === "d/x.json")!;
    expect(JSON.parse(new TextDecoder().decode(readZipEntry(p, e)))).toEqual({ invented: "x".repeat(2000) });
  });
  test("broken archives fail with a code", () => {
    const good = makeZip([{ name: "a.json", data: "[1, 2, 3]" }]);
    expect(codeOf(() => readZipEntries(writeZip(Buffer.from("not a zip at all, just invented text"))))).toBe("not-a-zip");
    expect(codeOf(() => readZipEntries(writeZip(Buffer.alloc(0))))).toBe("not-a-zip");
    expect(codeOf(() => readZipEntries(join(dir, "missing.zip")))).toBe("cannot-open");
    // Cut off the start: the central directory now points past the end of the data.
    expect(codeOf(() => readZipEntries(writeZip(good.subarray(10))))).toBe("bad-central-directory");
    const zip64 = Buffer.from(good);
    zip64.writeUInt32LE(0xffffffff, zip64.length - 6);
    expect(codeOf(() => readZipEntries(writeZip(zip64)))).toBe("zip64-unsupported");
    const multi = Buffer.from(good);
    multi.writeUInt16LE(1, multi.length - 18);
    expect(codeOf(() => readZipEntries(writeZip(multi)))).toBe("multi-disk-unsupported");
  });
  test("broken members fail with a code", () => {
    const read = (e: WriteEntry) => {
      const p = writeZip(makeZip([e]));
      return codeOf(() => readZipEntry(p, readZipEntries(p)[0]!));
    };
    expect(read({ name: "a.json", data: "[1]", crc32: 12345 })).toBe("crc-mismatch");
    expect(read({ name: "a.json", data: "[1]", method: 0, size: 99 })).toBe("size-mismatch");
    expect(read({ name: "a.json", data: "x".repeat(1000), size: 10 })).toBe("size-mismatch"); // inflates beyond the declared size
    expect(read({ name: "a.json", data: "[1]", size: 1000 })).toBe("size-mismatch");
    expect(read({ name: "a.json", data: "[1]", flags: 1 })).toBe("encrypted");
    expect(read({ name: "a.json", data: "[1]", method: 12 })).toBe("unsupported-method");
    expect(read({ name: "a.json", data: "[1]", method: 8, size: 0x7fffffff })).toBe("entry-too-large");
    const garbage = makeZip([{ name: "a.json", data: "[1]", method: 0 }]);
    // Mark stored data as deflated: the bytes are not a valid deflate stream.
    garbage.writeUInt16LE(8, garbage.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
    garbage.write("\xff\xff\xff", 30 + "a.json".length, "latin1");
    const p = writeZip(garbage);
    expect(codeOf(() => readZipEntry(p, readZipEntries(p)[0]!))).toBe("inflate-failed");
  });
  test("a truncated member fails", () => {
    const buf = makeZip([{ name: "a.json", data: "[1]" }]);
    const p = writeZip(buf);
    const e = readZipEntries(p)[0]!;
    writeFileSync(p, buf.subarray(0, 20));
    expect(codeOf(() => readZipEntry(p, e))).toBe("truncated");
  });
});

describe("project zips", () => {
  const exportWith = (name: string, zips: Record<string, Buffer>) => {
    const ex = join(dir, name);
    mkdirSync(join(ex, "projects"), { recursive: true });
    for (const [f, b] of Object.entries(zips)) writeFileSync(join(ex, "projects", f), b);
    return ex;
  };

  test("a valid zip yields 16 sources with stable labels, read in memory", () => {
    const ex = exportWith("valid", { "sample-project-42.zip": makeZip(projectEntries()) });
    const before = readdirSync(join(ex, "projects"));
    const sources = listSources(ex).filter((s) => s.kind === "project");
    expect(sources.map((s) => s.label)).toEqual(PROJECT_JSON_FILES.map((f) => `project#42/${f}`));
    expect(sources[0]!.inner).toEqual({ userId: 7, projectId: 42, memberId: 9 });
    expect(readSource(sources.find((s) => s.entity === "tasks")!)).toEqual([{ id: 1, file: "tasks.json" }]);
    expect(checkProjectZips(ex, { readData: true })).toMatchObject({ zips: 1, ok: 1, failed: 0, incomplete: [], messages: [] });
    expect(readdirSync(join(ex, "projects"))).toEqual(before);
  });

  test("unexpected and missing members are reported, the rest is read", () => {
    const entries = projectEntries().filter((e) => !e.name.endsWith("/tasks.json"));
    entries.push({ name: `${inner}/extra.json`, data: "{}" }, { name: "__MACOSX/", method: 0 });
    const ex = exportWith("unexpected", { "sample-project-42.zip": makeZip(entries) });
    const s = checkProjectZips(ex, { readData: true });
    expect(s).toMatchObject({ ok: 1, failed: 0, incomplete: [42] });
    expect(s.messages[0]).toContain("unexpected-member");
    expect(s.messages[0]).toContain("missing-member");
    const labels = listSources(ex).map((s) => s.label);
    expect(labels).toHaveLength(15);
    expect(labels).not.toContain("project#42/tasks.json");
  });

  test("an id mismatch is reported but the zip is used", () => {
    const ex = exportWith("mismatch", { "sample-project-43.zip": makeZip(projectEntries()) });
    expect(checkProjectZips(ex).messages).toEqual(["project#43: ok [project-id-mismatch]"]);
    expect(listSources(ex).filter((s) => s.kind === "project")).toHaveLength(16);
  });

  test.each([
    ["not a zip", Buffer.from("invented, not a zip"), "not-a-zip"],
    ["zip-slip member", makeZip([...projectEntries(), { name: `${inner}/../../evil.json`, data: "{}" }]), "unsafe-path"],
    ["duplicate member", makeZip([...projectEntries(), { name: `${inner}/tasks.json`, data: "[]" }]), "duplicate-member"],
    ["no inner folder", makeZip(PROJECT_JSON_FILES.map((f) => ({ name: f, data: "[]" }))), "no-inner-folder"],
    ["two inner folders", makeZip([...projectEntries(), ...projectEntries("7-project-42-for-member-10")]), "no-inner-folder"],
  ])("unusable zip: %s", (_name, buf, failure) => {
    const ex = exportWith(`bad-${failure}-${++n}`, { "sample-project-42.zip": buf, "other-project-5.zip": makeZip(projectEntries("7-project-5-for-member-9")) });
    expect(String(openProjectZip(listProjectZips(ex).zips.find((z) => z.projectId === 42)!).failure)).toBe(failure);
    const s = checkProjectZips(ex);
    expect(s).toMatchObject({ zips: 2, ok: 1, failed: 1 });
    expect(s.messages[0]).toStartWith(`project#42: failed (${failure})`);
    expect(() => listSources(ex)).toThrow(ProjectZipError);
    expect(() => listSources(ex)).toThrow(`project ids: 42 (${failure})`);
  });

  test("a corrupt member fails the data check and the read, naming the label only", () => {
    const entries = projectEntries().map((e) => (e.name.endsWith("/tasks.json") ? { ...e, crc32: 1 } : e));
    const ex = exportWith("corrupt", { "sample-project-42.zip": makeZip(entries) });
    expect(checkProjectZips(ex).failed).toBe(0); // central directory only
    const s = checkProjectZips(ex, { readData: true });
    expect(s.failed).toBe(1);
    expect(s.messages).toEqual(["project#42: failed (tasks.json: crc-mismatch)"]);
    const tasks = listSources(ex).find((x) => x.label === "project#42/tasks.json")!;
    expect(() => readSource(tasks)).toThrow("project#42/tasks.json: cannot read zip member (crc-mismatch)");
  });

  test("duplicate project ids in zip names", () => {
    const ex = exportWith("dupes", { "a-42.zip": makeZip(projectEntries()), "b-42.zip": makeZip(projectEntries()) });
    expect(checkProjectZips(ex)).toMatchObject({ failed: 2, ok: 0 });
    expect(() => listSources(ex)).toThrow(ProjectZipError);
  });

  test("folders extracted by older versions are ignored", () => {
    const ex = exportWith("old-folders", { "sample-project-42.zip": makeZip(projectEntries()) });
    mkdirSync(join(ex, "projects", "sample-project-42", inner), { recursive: true });
    writeFileSync(join(ex, "projects", "sample-project-42", inner, "tasks.json"), JSON.stringify([{ id: 999 }]));
    const tasks = listSources(ex).find((x) => x.label === "project#42/tasks.json")!;
    expect(tasks.path.endsWith(".zip")).toBe(true);
    expect(readSource(tasks)).toEqual([{ id: 1, file: "tasks.json" }]);
    expect(readdirSync(join(ex, "projects")).sort()).toEqual(["sample-project-42", "sample-project-42.zip"]);
  });
});
