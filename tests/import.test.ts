import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importExport, safeLocation, type ImportResult } from "../src/import/import";
import { listProjectZips } from "../src/lib/zip";
import { readZipEntries, readZipEntry } from "../src/lib/zip-reader";
import { makeZip } from "./zip-writer";
import { makeSampleExport } from "../scripts/make-sample-export";

const SECRETS = new Set(["invoices.hash", "estimates.hash", "attachments.download_url", "attachments.preview_url", "attachments.thumbnail_url", "files.download_url", "files.preview_url", "files.thumbnail_url"]);

let dir: string;
let exportDir: string;
let dbPath: string;
let result: ImportResult;
let db: Database;
let exportBefore: string[];

/** Every path below a directory with its size and modification time. */
function snapshot(root: string): string[] {
  const out: string[] = [];
  const visit = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const st = statSync(p);
      out.push(`${p.slice(root.length)} ${st.size} ${st.mtimeMs}`);
      if (e.isDirectory()) visit(p);
    }
  };
  visit(root);
  return out.sort();
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ac-import-test-"));
  exportDir = makeSampleExport(join(dir, "export"));
  exportBefore = snapshot(exportDir);
  dbPath = join(dir, "archive.sqlite");
  result = importExport(exportDir, { dbPath, secretFields: SECRETS });
  db = new Database(dbPath, { readonly: true });
});
afterAll(() => {
  db?.close();
  rmSync(dir, { recursive: true, force: true });
});

const n = (sql: string) => (db.query(sql).get() as { n: number }).n;

describe("import of the sample export", () => {
  test("count check passes, no issues", () => {
    expect(result.check.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.rejected).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM projects")).toBe(3);
    expect(result.zips).toMatchObject({ zips: 3, ok: 3, failed: 0, incomplete: [] });
  });
  test("reads the project zips in memory: the export directory is unchanged", () => {
    expect(snapshot(exportDir)).toEqual(exportBefore);
  });
  test.skipIf(!Bun.which("unzip"))("raw JSON equals the zip contents (system unzip as an independent reader)", () => {
    const z = listProjectZips(exportDir).zips[0]!;
    const member = readZipEntries(z.zipPath).find((e) => e.name.endsWith("/tasks.json"))!.name;
    const r = Bun.spawnSync(["unzip", "-p", z.zipPath, member], { stdout: "pipe" });
    const expected = (JSON.parse(r.stdout.toString()) as { id: number }[]).sort((a, b) => a.id - b.id);
    const ids = expected.map((t) => t.id);
    const raw = db.query(`SELECT raw FROM tasks WHERE id IN (${ids.join(",")}) ORDER BY id`).all() as { raw: string }[];
    expect(raw.map((x) => JSON.parse(x.raw))).toEqual(expected);
  });
  test("secrets are neither columns nor in raw JSON", () => {
    expect(n("SELECT COUNT(*) AS n FROM pragma_table_info('invoices') WHERE name = 'hash'")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM invoices WHERE json_type(raw, '$.hash') IS NOT NULL")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM attachments WHERE json_type(raw, '$.download_url') IS NOT NULL")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM attachments WHERE json_type(raw, '$.location') IS NOT NULL")).toBeGreaterThan(0);
  });
  test("raw JSON keeps every other field", () => {
    const row = db.query("SELECT raw FROM tasks LIMIT 1").get() as { raw: string };
    expect(Object.keys(JSON.parse(row.raw))).toContain("body_formatted");
  });
  test("HTML is sanitized and inline images point to local attachments", () => {
    expect(n("SELECT COUNT(*) AS n FROM tasks WHERE body_html LIKE '%<script%' OR body_html LIKE '%onclick%' OR body_html LIKE '%javascript:%' OR body_html LIKE '%<iframe%'")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM tasks WHERE body_html LIKE '%src=\"/api/attachments/%'")).toBe(3);
    expect(n("SELECT COUNT(*) AS n FROM comments WHERE body_html LIKE '%src=\"/api/attachments/%'")).toBe(3);
    expect(result.sanitize.externalImages).toBe(3);
  });
  test("full-text search, diacritics-insensitive", () => {
    expect(n("SELECT COUNT(*) AS n FROM search WHERE search MATCH 'cafe'")).toBeGreaterThan(0);
    expect(n("SELECT COUNT(*) AS n FROM search WHERE search MATCH 'brochure' AND entity = 'projects'")).toBe(1);
    expect(n("SELECT COUNT(*) AS n FROM search WHERE search MATCH 'scope' AND entity = 'comments'")).toBe(1);
  });
  test("former users and cross-project task lists", () => {
    expect(n("SELECT COUNT(*) AS n FROM people WHERE is_former = 1")).toBe(2);
    expect(n("SELECT COUNT(*) AS n FROM people WHERE is_former = 0")).toBe(5);
    expect(n("SELECT COUNT(*) AS n FROM tasks t JOIN task_lists l ON l.id = t.task_list_id WHERE l.project_id <> t.project_id")).toBe(1);
  });
  test("files map to upload/ and unreferenced uploads are listed", () => {
    expect(n("SELECT COUNT(*) AS n FROM attachments WHERE local_path IS NULL OR file_exists = 0")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM upload_files WHERE referenced_by_table IS NULL")).toBe(3);
    expect(n("SELECT COUNT(*) AS n FROM upload_files WHERE referenced_by_table IS NULL AND (in_index = 0 OR on_disk = 0)")).toBe(2);
    expect(n("SELECT COUNT(*) AS n FROM invoice_items")).toBe(9);
    expect(n("SELECT COUNT(*) AS n FROM estimate_items")).toBe(9);
  });
  test("import is repeatable", () => {
    const again = importExport(exportDir, { dbPath, secretFields: SECRETS });
    expect(again.tables).toEqual(result.tables);
    expect(again.zips.ok).toBe(3);
  });
});

describe("safeLocation", () => {
  const up = "/x/upload";
  const hex = "a".repeat(128);
  test("accepts the export pattern", () => {
    expect(safeLocation(up, `2019-01/${hex}.png`)).toBe(`2019-01/${hex}.png`);
    expect(safeLocation(up, `2019-01/${hex}`)).toBe(`2019-01/${hex}`);
  });
  test("rejects traversal and other shapes", () => {
    for (const bad of ["../../etc/passwd", `2019-01/../${hex}.png`, `/etc/${hex}`, `2019-01/${hex}.png/..`, "", 42, null, `2019-01\\${hex}.png`]) expect(safeLocation(up, bad)).toBeNull();
  });
});

describe("import of a tampered export", () => {
  let t: ImportResult;
  let tdb: Database;
  beforeAll(() => {
    const ex = makeSampleExport(join(dir, "tampered"));
    // Rewrite the first project zip with tampered members.
    const z = listProjectZips(ex).zips[0]!;
    const members = new Map(readZipEntries(z.zipPath).map((e) => [e.name.split("/").pop()!, { name: e.name, data: readZipEntry(z.zipPath, e) }]));
    const json = (f: string) => JSON.parse(new TextDecoder().decode(members.get(f)!.data));
    const put = (f: string, v: unknown) => (members.get(f)!.data = new TextEncoder().encode(JSON.stringify(v)));
    const att = json("attachments.json");
    att[0].location = "../../../etc/passwd";
    att[0].api_token = "invented-secret";
    att[0].unexpected_field = { nested: true };
    att[0].size = "large";
    delete att[0].md5;
    put("attachments.json", att);
    const tasks = json("tasks.json");
    tasks.push({ ...tasks[0] }); // duplicate id
    tasks.push("not an object");
    put("tasks.json", tasks);
    writeFileSync(z.zipPath, makeZip([...members.values()].filter((m) => !m.name.endsWith("/"))));
    const p = join(dir, "tampered.sqlite");
    t = importExport(ex, { dbPath: p, secretFields: SECRETS });
    tdb = new Database(p, { readonly: true });
  });
  afterAll(() => tdb?.close());

  test("mismatches are reported by key path", () => {
    const kinds = t.issues.map((i) => `${i.entity}:${i.path}:${i.kind}`);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "attachments:location:unsafe-location",
        "attachments:api_token:secret-dropped",
        "attachments:unexpected_field:unexpected-key",
        "attachments:size:wrong-type",
        "attachments:md5:missing-key",
        "tasks:id:duplicate-id",
        "tasks:<record>:wrong-type",
      ]),
    );
    expect(JSON.stringify(t.issues)).not.toContain("invented-secret");
  });
  test("nothing is lost silently: rejected rows are kept, count check still balances", () => {
    expect(t.rejected).toBe(2);
    expect(t.check.ok).toBe(true);
    const row = tdb.query("SELECT local_path, raw FROM attachments WHERE local_path IS NULL").get() as { local_path: null; raw: string };
    const raw = JSON.parse(row.raw);
    expect(raw.unexpected_field).toEqual({ nested: true });
    expect(raw.api_token).toBeUndefined();
  });
});
