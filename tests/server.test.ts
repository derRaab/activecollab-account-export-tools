import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { importExport } from "../src/import/import";
import { exportKey } from "../src/lib/export-dir";
import { createApp } from "../src/server/app";
import { APP_DATA_DIR, listDir, startDir } from "../src/server/browse";
import { previewKind, resolveStored, serveStored, sniffMime } from "../src/server/files";
import { Registry, type Importer } from "../src/server/registry";
import { ftsQuery, HL_END, HL_START } from "../src/server/search";
import { APP_CSP, contentDisposition, FILE_CSP, PDF_CSP } from "../src/server/security";
import { makeSampleExport } from "../scripts/make-sample-export";

const SECRETS = new Set(["invoices.hash", "estimates.hash", "attachments.download_url", "attachments.preview_url", "attachments.thumbnail_url", "files.download_url", "files.preview_url", "files.thumbnail_url"]);
const HEX = "a".repeat(128);

let dir: string;
let exportDir: string;
let key: string;
let registry: Registry;
let app: (r: Request) => Promise<Response>;
let staticDir: string;
const imports: string[] = [];
const importer: Importer = async (d, dbPath) => {
  imports.push(dbPath);
  await Bun.sleep(30); // like the worker: the import finishes later
  return importExport(d, { dbPath, secretFields: SECRETS }).check.ok;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ac-server-test-"));
  exportDir = makeSampleExport(join(dir, "export"));
  key = exportKey(exportDir);
  const buildRoot = join(dir, "build");
  registry = new Registry(buildRoot, importer);
  importExport(exportDir, { dbPath: registry.dbPath(key), secretFields: SECRETS });
  // Tamper with two records of our own copy: a path escaping upload/, and a symlink that leaves it.
  const outside = join(dir, "outside-secret.txt");
  writeFileSync(outside, "outside");
  mkdirSync(join(exportDir, "upload/2019-01"), { recursive: true });
  symlinkSync(outside, join(exportDir, `upload/2019-01/${HEX}.png`));
  const db = new Database(registry.dbPath(key));
  db.run(`UPDATE attachments SET local_path = '../users.json' WHERE id = 1067`);
  db.run(`UPDATE attachments SET local_path = '2019-01/${HEX}.png' WHERE id = 1120`);
  // An orphaned upload that is the same symlink.
  db.run(`INSERT INTO upload_files (path, size, in_index, on_disk) VALUES ('2019-01/${HEX}.png', 7, 0, 1)`);
  db.close();
  registry.open(exportDir);

  staticDir = join(dir, "web");
  mkdirSync(join(staticDir, "assets"), { recursive: true });
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(staticDir, "assets/app.js"), "console.log(1)");
  writeFileSync(join(dir, "secret.txt"), "secret");
  app = createApp({ registry, staticDir });
});
afterAll(() => {
  registry?.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}) => app(new Request(`http://127.0.0.1:4318${path}`, { headers }));
const post = (path: string, body: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
  app(new Request(`http://127.0.0.1:4318${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
const api = (p: string) => `/api/x/${key}${p}`;
const body = async <T = any>(r: Response) => (await r.json()) as T;

describe("security headers", () => {
  test("API responses carry the strict CSP and hardening headers", async () => {
    const r = await get(api("/projects"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(APP_CSP);
    expect(APP_CSP).toContain("script-src 'self'");
    expect(APP_CSP).toContain("img-src 'self'");
    expect(APP_CSP).not.toContain("unsafe-inline");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  test("static app shell gets the same headers, and unknown routes fall back to index.html", async () => {
    const r = await get("/x/abc/projects/1");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("<title>app</title>");
    expect(r.headers.get("content-security-policy")).toBe(APP_CSP);
    expect((await get("/assets/app.js")).headers.get("cache-control")).toContain("immutable");
    expect((await get("/assets/missing.js")).status).toBe(404);
    expect(await (await get("/x/abc/people/email%3Aa%40b.example")).text()).toContain("<title>app</title>");
  });
  test("errors are 404 JSON without details", async () => {
    const r = await get(api("/tasks/999999"));
    expect(r.status).toBe(404);
    expect(await body(r)).toEqual({ error: "not-found" });
  });
});

describe("request checks", () => {
  test("foreign Host headers are rejected (DNS rebinding)", async () => {
    expect((await get(api("/projects"), { Host: "evil.example:4318" })).status).toBe(421);
    expect((await get(api("/projects"), { Host: "localhost:4318" })).status).toBe(200);
  });
  test("POST requires JSON and a loopback Origin", async () => {
    expect((await post("/api/exports/open", { dir: exportDir }, { "Content-Type": "text/plain" })).status).toBe(403);
    expect((await post("/api/exports/open", { dir: exportDir }, { "Content-Type": "application/json", Origin: "https://evil.example" })).status).toBe(403);
    expect((await post("/api/exports/open", { dir: exportDir }, { "Content-Type": "application/json", Origin: "http://127.0.0.1:5173" })).status).toBe(200);
  });
  test("only GET and POST", async () => {
    expect((await app(new Request(`http://127.0.0.1:4318${api("/projects")}`, { method: "DELETE" }))).status).toBe(405);
  });
  test("invalid export keys are not found", async () => {
    expect((await get("/api/x/..%2F..%2Fetc/projects")).status).toBe(404);
    expect((await get("/api/x/000000000000/projects")).status).toBe(404);
  });
});

describe("path traversal", () => {
  test("file routes take numeric ids only", async () => {
    for (const p of ["/attachments/..%2F..%2Fusers.json/view", "/attachments/1007%2F..%2F..%2Fusers.json/download", "/attachments/-1/view", "/attachments/1e3/view", "/files/..%2Fprojects/download"]) {
      const r = await get(api(p));
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).toContain("application/json");
    }
  });
  test("a stored path outside upload/ is refused", async () => {
    const r = await get(api("/attachments/1067/view"));
    expect(r.status).toBe(404);
    expect(await body(r)).toEqual({ error: "file-unavailable" });
  });
  test("a symlink inside upload/ that points outside is refused", async () => {
    expect((await get(api("/attachments/1120/view"))).status).toBe(404);
    expect(resolveStored(join(exportDir, "upload"), `2019-01/${HEX}.png`)).toBeNull();
  });
  test("resolveStored rejects anything but YYYY-MM/<hash>[.ext]", () => {
    const up = join(exportDir, "upload");
    for (const p of ["../users.json", "/etc/passwd", "2019-01/../../users.json", `2019-01/${HEX}.png/..`, "", null]) expect(resolveStored(up, p)).toBeNull();
  });
  test("static files can't escape the app folder", async () => {
    for (const p of ["/..%2Fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%2F..%2Fsecret.txt", "/..%5Csecret.txt"]) {
      const r = await get(p);
      expect(await r.text()).not.toContain("secret");
    }
  });
  test("folder browser starts in the app's data/ folder, else the app folder, else Home", async () => {
    const data = join(dir, "app", "data");
    mkdirSync(data, { recursive: true });
    expect(startDir(data, join(dir, "app"))).toBe(data);
    expect(startDir(join(dir, "app", "missing"), join(dir, "app"))).toBe(join(dir, "app"));
    expect(startDir(join(dir, "x"), join(dir, "y"))).toBe(homedir());
    expect(listDir(null, data).path).toBe(data);
    expect(listDir("relative/path", data).path).toBe(data);
    // The API starts where startDir() says, whatever export was opened last.
    const l = await body<{ path: string }>(await get("/api/fs"));
    expect(l.path).toBe(startDir());
    expect(APP_DATA_DIR).toEndWith("/data");
  });
});

describe("file serving", () => {
  test("/inline serves images inline", async () => {
    const r = await get(api("/attachments/1007/inline"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("content-disposition")).toStartWith("inline;");
    expect(r.headers.get("content-security-policy")).toBe(FILE_CSP);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await r.arrayBuffer()).slice(1, 4)).toEqual(new TextEncoder().encode("PNG"));
  });
  test("the unkeyed /api/attachments/<id>/inline uses the active export", async () => {
    expect((await get("/api/attachments/1007/inline")).status).toBe(200);
  });
  test("/inline refuses non-images", async () => {
    expect((await get(api("/attachments/1032/inline"))).status).toBe(415);
  });
  test("PDF preview is inline without sandbox; download is octet-stream", async () => {
    const v = await get(api("/attachments/1032/view"));
    expect(v.headers.get("content-type")).toBe("application/pdf");
    expect(v.headers.get("content-security-policy")).toBe(PDF_CSP);
    const d = await get(api("/attachments/1032/download"));
    expect(d.headers.get("content-type")).toBe("application/octet-stream");
    expect(d.headers.get("content-disposition")).toStartWith("attachment;");
    expect(d.headers.get("content-disposition")).toContain("filename*=UTF-8''Client%20brief%20%28sample%29.pdf");
  });
  test("SVG and HTML are always downloads", () => {
    expect(previewKind("image/svg+xml")).toBeNull();
    expect(previewKind("text/html")).toBeNull();
    const r = serveStored(join(exportDir, "users.json"), "x.svg", "image/svg+xml", { disposition: "inline" })!;
    expect(r.headers.get("content-type")).toBe("application/octet-stream");
    expect(r.headers.get("content-disposition")).toStartWith("attachment;");
    expect(serveStored(join(exportDir, "users.json"), "x.svg", "image/svg+xml", { disposition: "inline", imagesOnly: true })).toBeNull();
  });
  test("Content-Disposition can't be broken by file names", () => {
    const h = contentDisposition("attachment", 'a"b\r\nSet-Cookie: x=1;/..\\ü.pdf');
    expect(h).not.toMatch(/[\r\n]/);
    expect(h.split('"').length).toBe(3);
    expect(h).toContain("filename*=UTF-8''");
  });
});

describe("orphaned files", () => {
  type Orphan = { path: string; month: string; name: string; size: number; inIndex: boolean; onDisk: boolean; available: boolean; type: string };
  let rows: Orphan[];
  beforeAll(async () => {
    rows = await body<Orphan[]>(await get(api("/orphaned-files")));
  });
  const byMonth = (m: string) => rows.find((r) => r.month === m)!;

  test("lists every unreferenced upload with its status and detected type", async () => {
    expect(rows.map((r) => [r.month, r.inIndex, r.onDisk, r.available, r.type])).toEqual([
      ["2019-01", false, true, false, ""], // symlink out of upload/: listed, never served
      ["2019-04", true, true, true, "image/png"],
      ["2019-05", false, true, true, "application/pdf"],
      ["2019-06", true, false, false, ""],
    ]);
    expect(byMonth("2019-04").path).toBe(`2019-04/${byMonth("2019-04").name}`);
    expect(byMonth("2019-04").size).toBeGreaterThan(0);
    const o = await body(await get(api("")));
    expect(o.overview.counts.orphanedFiles).toBe(4);
  });
  test("view shows previewable types inline, download is always octet-stream", async () => {
    const png = byMonth("2019-04");
    const v = await get(api(`/orphaned-files/${png.path}/view`));
    expect(v.status).toBe(200);
    expect(v.headers.get("content-type")).toBe("image/png");
    expect(v.headers.get("content-security-policy")).toBe(FILE_CSP);
    expect(v.headers.get("x-content-type-options")).toBe("nosniff");
    const pdf = await get(api(`/orphaned-files/${byMonth("2019-05").path}/view`));
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const d = await get(api(`/orphaned-files/${png.path}/download`));
    expect(d.headers.get("content-type")).toBe("application/octet-stream");
    expect(d.headers.get("content-disposition")).toStartWith("attachment;");
  });
  test("only orphaned uploads on disk inside upload/ are served", async () => {
    expect((await get(api(`/orphaned-files/${byMonth("2019-06").path}/view`))).status).toBe(404); // not on disk
    expect((await get(api(`/orphaned-files/2019-01/${HEX}.png/view`))).status).toBe(404); // symlink out of upload/
    const db = new Database(registry.dbPath(key), { readonly: true });
    const referenced = (db.query(`SELECT path FROM upload_files WHERE referenced_by_table IS NOT NULL LIMIT 1`).get() as { path: string }).path;
    db.close();
    expect((await get(api(`/orphaned-files/${referenced}/download`))).status).toBe(404); // has a record: use its own route
    for (const bad of ["../users.json", "2019-04/..%2F..%2Fusers.json", `2019-04/${"g".repeat(128)}`, `2019/${HEX}`, `2019-04/${HEX}.png/x`, "%2e%2e/%2e%2e"]) {
      expect((await get(api(`/orphaned-files/${bad}/view`))).status).toBe(404);
    }
  });
  test("type detection by content", () => {
    const f = (name: string, data: string | Uint8Array) => {
      const p = join(dir, name);
      writeFileSync(p, data);
      return sniffMime(p);
    };
    expect(f("a", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(f("b", "GIF89a....")).toBe("image/gif");
    expect(f("c", "RIFF\0\0\0\0WEBPVP8 ")).toBe("image/webp");
    expect(f("d", "PK\x03\x04rest")).toBe("application/zip");
    expect(f("e", "Invented plain text, ümlauts too.\n")).toBe("text/plain");
    expect(f("f", `${"x".repeat(4095)}ü`)).toBe("text/plain"); // multi-byte character cut by the sample
    expect(f("g", "<svg xmlns='http://www.w3.org/2000/svg'/>")).toBe("text/plain"); // served as text, never as SVG
    expect(f("h", new Uint8Array([0x00, 0x01, 0x02]))).toBe("application/octet-stream");
    expect(f("i", new Uint8Array([0xc3]))).toBe("application/octet-stream");
    expect(sniffMime(join(dir, "missing"))).toBe("application/octet-stream");
  });
});

describe("records", () => {
  test("project list with filters", async () => {
    const all = await body<{ id: number }[]>(await get(api("/projects")));
    expect(all.map((p) => p.id).sort()).toEqual([101, 102, 103]);
    expect((await body<{ id: number }[]>(await get(api("/projects?status=completed")))).map((p) => p.id)).toEqual([103]);
    expect((await body<{ id: number }[]>(await get(api("/projects?q=spring")))).map((p) => p.id)).toEqual([102]);
    expect((await body<{ id: number }[]>(await get(api("/projects?q=%25")))).length).toBe(0);
  });
  test("task lists of another project are marked", async () => {
    const r = await body<{ lists: { id: number; foreignProject: { id: number } | null; tasks: { id: number }[] }[] }>(await get(api("/projects/102/tasks")));
    const foreign = r.lists.find((l) => l.foreignProject);
    expect(foreign?.foreignProject?.id).toBe(101);
    expect(foreign?.tasks.map((t) => t.id)).toContain(1063);
  });
  test("task bodies point inline images at the keyed route", async () => {
    const t = await body<{ bodyHtml: string; attachments: unknown[] }>(await get(api("/tasks/1006")));
    expect(t.bodyHtml).toContain(`/api/x/${key}/attachments/1007/inline`);
    expect(t.bodyHtml).not.toContain(`"/api/attachments/`);
    expect(t.attachments.length).toBe(1);
  });
  test("former users are linkable people", async () => {
    const list = await body<{ key: string; former: boolean }[]>(await get(api("/people")));
    const former = list.filter((p) => p.former);
    expect(former.length).toBe(2);
    const p = await get(api(`/people/${encodeURIComponent(former[0]!.key)}`));
    expect(p.status).toBe(200);
    expect((await get(api("/people/%E0%A4%A"))).status).toBe(404);
  });
  test("invoices and estimates with line items", async () => {
    const inv = await body<{ items: { position: number }[]; totals: { total: string } }>(await get(api("/invoices/2")));
    expect(inv.items.length).toBeGreaterThan(0);
    expect(typeof inv.totals.total).toBe("string");
    expect((await get(api("/estimates/1"))).status).toBe(200);
  });
  test("secret fields are not in raw JSON", async () => {
    const inv = await body<{ raw: Record<string, unknown> }>(await get(api("/invoices/1")));
    expect(inv.raw).not.toHaveProperty("hash");
    const att = await body<{ raw: Record<string, unknown> }>(await get(api("/attachments/1007")));
    expect(att.raw).not.toHaveProperty("download_url");
  });
});

describe("search", () => {
  test("user input never becomes FTS syntax", () => {
    expect(ftsQuery('"foo" OR bar* NEAR(x) -y title:z')).toBe(`"foo"* "OR"* "bar"* "NEAR"* "x"* "y"* "title"* "z"*`);
    expect(ftsQuery('*** "" ()')).toBeNull();
  });
  test("hostile queries don't fail", async () => {
    for (const q of ['"', "*", "NEAR(", "a OR", "title:", "(((", "-", "'; DROP TABLE tasks; --", "%"]) {
      const r = await get(api(`/search?q=${encodeURIComponent(q)}`));
      expect(r.status).toBe(200);
    }
  });
  test("prefix and diacritics-insensitive matching with highlight markers", async () => {
    const r = await body<{ total: number; hits: { title: string }[] }>(await get(api("/search?q=cafe")));
    expect(r.total).toBeGreaterThan(0);
    expect(r.hits[0]!.title).toContain(`${HL_START}café${HL_END}`);
  });
  test("comment hits link to their parent with an anchor", async () => {
    const r = await body<{ hits: { entity: string; target: { type: string; commentId?: number } }[] }>(await get(api("/search?q=looks+good&type=comments")));
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits.every((h) => h.entity === "comments")).toBe(true);
    expect(r.hits[0]!.target.type).toBe("task");
    expect(r.hits[0]!.target.commentId).toBeNumber();
  });
  test("project filter and counts", async () => {
    const r = await body<{ total: number; counts: Record<string, number>; hits: { projectId: number }[] }>(await get(api("/search?q=requirements&project=101")));
    expect(r.hits.every((h) => h.projectId === 101)).toBe(true);
    expect(r.total).toBe(Object.values(r.counts).reduce((a, b) => a + b, 0));
  });
  test("former users are found", async () => {
    const r = await body<{ hits: { target: { type: string; key?: string } }[] }>(await get(api("/search?q=gia&type=people")));
    expect(r.hits.some((h) => h.target.type === "person" && h.target.key === "email:gia@old-agency.example")).toBe(true);
  });
});

describe("exports", () => {
  test("recent list and status", async () => {
    const r = await body<{ exports: { key: string; status: string }[]; active: string }>(await get("/api/exports"));
    expect(r.active).toBe(key);
    expect(r.exports[0]).toMatchObject({ key, status: "ready" });
  });
  test("opening a non-export is refused with generic part names", async () => {
    const r = await post("/api/exports/open", { dir: dir });
    expect(r.status).toBe(422);
    expect((await body(r)).missing).toContain("users.json");
    expect((await post("/api/exports/open", { dir: "relative/path" })).status).toBe(400);
  });
  test("opening an export without a database imports it", async () => {
    const other = makeSampleExport(join(dir, "export2"));
    const before = Date.now();
    const r = await body<{ key: string; status: string; importStartedAt: string | null }>(await post("/api/exports/open", { dir: other }));
    expect(r.status).toBe("importing");
    // The start time lets the importing view show how long it has been running, also after a reload.
    expect(Date.parse(r.importStartedAt!)).toBeGreaterThanOrEqual(before - 1000);
    expect((await get(`/api/x/${r.key}/projects`)).status).toBe(409);
    await registry.idle();
    expect((await get(`/api/x/${r.key}/projects`)).status).toBe(200);
    const done = (await body<{ exports: { key: string; status: string; importStartedAt: string | null }[] }>(await get("/api/exports"))).exports.find((e) => e.key === r.key)!;
    expect(done).toMatchObject({ status: "ready", importStartedAt: null });
    expect(imports.length).toBe(1);
    expect((await post(`/api/exports/${r.key}/forget`, {})).status).toBe(200);
    expect((await body<{ exports: { key: string }[] }>(await get("/api/exports"))).exports.map((e) => e.key)).not.toContain(r.key);
  });
  test("folder browser lists directories only and marks exports", () => {
    writeFileSync(join(dir, "a-file.txt"), "x");
    const l = listDir(dir);
    expect(l.dirs.map((d) => d.name)).not.toContain("a-file.txt");
    expect(l.dirs.find((d) => d.name === "export")?.isExport).toBe(true);
    const inside = listDir(exportDir);
    expect(inside.isExport).toBe(true);
    expect(inside.dirs).toEqual([]);
    expect(listDir(join(dir, "nope")).error).toBe("not-found");
  });
  test("folder browser shortcuts: Home always, the others only if their folder exists", () => {
    const { shortcuts } = listDir(dir);
    expect(shortcuts[0]?.kind).toBe("home");
    for (const s of shortcuts.slice(1)) {
      expect(["data", "sample"]).toContain(s.kind);
      expect(statSync(s.path).isDirectory()).toBe(true);
    }
  });
  test("folder browser starts in the app's data/ folder, else the app folder, else Home", async () => {
    const data = join(dir, "app", "data");
    mkdirSync(data, { recursive: true });
    expect(startDir(data, join(dir, "app"))).toBe(data);
    expect(startDir(join(dir, "app", "missing"), join(dir, "app"))).toBe(join(dir, "app"));
    expect(startDir(join(dir, "x"), join(dir, "y"))).toBe(homedir());
    expect(listDir(null, data).path).toBe(data);
    expect(listDir("relative/path", data).path).toBe(data);
    // The API starts where startDir() says, whatever export was opened last.
    const l = await body<{ path: string }>(await get("/api/fs"));
    expect(l.path).toBe(startDir());
    expect(APP_DATA_DIR).toEndWith("/data");
  });
});
