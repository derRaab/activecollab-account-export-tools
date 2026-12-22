/**
 * Smoke test of the single executable (scripts/build-exe.ts), with the invented sample export only.
 * Builds the binary into a temporary folder, starts it from another working directory, chooses and opens the
 * sample through the folder browser API, waits for the import (worker) and requests every page and API route.
 */
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSampleExport } from "../scripts/make-sample-export";
import { exportKey, REPO_ROOT } from "../src/lib/export-dir";
import { APP_CSP } from "../src/server/security";

let dir: string;
let binDir: string;
let exportDir: string;
let key: string;
let base: string;
let proc: ReturnType<typeof Bun.spawn> | null = null;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ac-exe-test-"));
  binDir = join(dir, "bin");
  const exe = join(binDir, "activecollab-archive");
  const build = Bun.spawnSync([process.execPath, join(REPO_ROOT, "scripts/build-exe.ts"), "--outfile", exe], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
  if (build.exitCode !== 0) throw new Error(`build:exe failed (exit ${build.exitCode})`);
  exportDir = makeSampleExport(join(dir, "exports/sample"));
  key = exportKey(exportDir);
  const cwd = join(dir, "elsewhere");
  mkdirSync(cwd);
  proc = Bun.spawn([exe, "--port", "0"], { cwd, stdout: "pipe", stderr: "inherit", env: { PATH: process.env.PATH ?? "" } });
  // Wait for the URL line on stdout.
  const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
  let out = "";
  const deadline = Date.now() + 15_000;
  while (!/http:\/\/127\.0\.0\.1:\d+\//.test(out)) {
    if (Date.now() > deadline) throw new Error("executable did not start");
    const { value, done } = await reader.read();
    if (done) throw new Error("executable exited");
    out += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  base = /http:\/\/127\.0\.0\.1:\d+/.exec(out)![0];
}, 60_000);

afterAll(async () => {
  proc?.kill();
  await proc?.exited;
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, init: RequestInit = {}) => fetch(base + path, init);
const getJson = async <T = any>(path: string): Promise<T> => {
  const r = await get(path);
  expect({ path, status: r.status }).toEqual({ path, status: 200 });
  expect(r.headers.get("content-type")).toContain("application/json");
  return (await r.json()) as T;
};

describe("single executable", () => {
  test("serves the embedded UI with the app headers and SPA fallback", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("content-security-policy")).toBe(APP_CSP);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    const html = await r.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
    expect(assets.some((a) => a.endsWith(".js"))).toBe(true);
    expect(assets.some((a) => a.endsWith(".css"))).toBe(true);
    for (const a of assets) {
      const ar = await get(a);
      expect(ar.status).toBe(200);
      expect(ar.headers.get("content-type")).toMatch(a.endsWith(".js") ? /javascript/ : /text\/css/);
      expect(ar.headers.get("cache-control")).toContain("immutable");
      expect(ar.headers.get("content-security-policy")).toBe(APP_CSP);
    }
    expect((await get("/assets/missing.js")).status).toBe(404);
    expect(await (await get("/x/abc/people/email:a@b.example")).text()).toBe(html);
  });

  test("refuses non-loopback Host headers", async () => {
    expect((await get("/api/exports", { headers: { Host: "evil.example" } })).status).toBe(421);
  });

  test("opens the sample through the folder browser and imports it in the worker", async () => {
    const listing = await getJson<{ dirs: { name: string; path: string; isExport: boolean }[] }>(`/api/fs?path=${encodeURIComponent(join(dir, "exports"))}`);
    const entry = listing.dirs.find((d) => d.name === "sample");
    expect(entry?.isExport).toBe(true);
    const open = await get("/api/exports/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: entry!.path }) });
    expect(open.status).toBe(200);
    expect(((await open.json()) as { key: string }).key).toBe(key);

    const deadline = Date.now() + 30_000;
    let status = "";
    while (status !== "ready" && Date.now() < deadline) {
      const list = await getJson<{ exports: { key: string; status: string }[] }>("/api/exports");
      status = list.exports.find((e) => e.key === key)?.status ?? "";
      expect(status).not.toBe("error");
      if (status !== "ready") await Bun.sleep(100);
    }
    expect(status).toBe("ready");

    // Data lives next to the executable, not in the repository or the working directory.
    const dbPath = join(binDir, "data/build", key, "archive.sqlite");
    expect(existsSync(dbPath)).toBe(true);
    expect(existsSync(join(binDir, "data/build/recent.json"))).toBe(true);
    expect(existsSync(join(REPO_ROOT, "data/build", key))).toBe(false);
    expect(existsSync(join(dir, "elsewhere/data"))).toBe(false);

    // The embedded secret-fields list was applied.
    const db = new Database(dbPath, { readonly: true });
    expect(db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM invoices`).get()!.n).toBeGreaterThan(0);
    expect(db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM invoices WHERE json_type(raw, '$.hash') IS NOT NULL`).get()!.n).toBe(0);
    db.close();
  }, 60_000);

  test("serves every page and API route of the imported sample", async () => {
    const db = new Database(join(binDir, "data/build", key, "archive.sqlite"), { readonly: true });
    const id = (sql: string) => {
      const row = db.query<{ id: number | string }, []>(sql).get();
      expect(row).not.toBeNull();
      return row!.id;
    };
    const project = id(`SELECT project_id AS id FROM tasks GROUP BY project_id ORDER BY COUNT(*) DESC LIMIT 1`);
    const ids = {
      task: id(`SELECT id FROM tasks LIMIT 1`),
      discussion: id(`SELECT id FROM discussions LIMIT 1`),
      note: id(`SELECT id FROM notes LIMIT 1`),
      attachment: id(`SELECT id FROM attachments WHERE file_exists = 1 LIMIT 1`),
      file: id(`SELECT id FROM project_files WHERE file_exists = 1 LIMIT 1`),
      invoice: id(`SELECT id FROM invoices LIMIT 1`),
      estimate: id(`SELECT id FROM estimates LIMIT 1`),
      company: id(`SELECT id FROM companies LIMIT 1`),
      user: id(`SELECT key AS id FROM people WHERE is_former = 0 LIMIT 1`),
      former: id(`SELECT key AS id FROM people WHERE is_former = 1 LIMIT 1`),
    };
    db.close();

    const routes = [
      "",
      "/projects",
      "/projects?status=completed&q=a",
      `/projects/${project}`,
      ...["tasks", "discussions", "notes", "files", "time", "expenses"].map((t) => `/projects/${project}/${t}`),
      `/tasks/${ids.task}`,
      `/discussions/${ids.discussion}`,
      `/notes/${ids.note}`,
      `/attachments/${ids.attachment}`,
      `/files/${ids.file}`,
      "/search?q=a",
      "/invoices",
      `/invoices/${ids.invoice}`,
      "/estimates",
      `/estimates/${ids.estimate}`,
      "/people",
      `/people/${encodeURIComponent(String(ids.user))}`,
      `/people/${encodeURIComponent(String(ids.former))}`,
      "/companies",
      `/companies/${ids.company}`,
      "/orphaned-files",
    ];
    const shell = await (await get("/")).text();
    for (const r of routes) {
      const page = await get(`/x/${key}${r}`);
      expect({ r, status: page.status }).toEqual({ r, status: 200 });
      expect(await page.text()).toBe(shell);
      await getJson(`/api/x/${key}${r}`);
    }
    await getJson(`/api/x/${key}/lookups`);

    for (const [kind, fid] of [["attachments", ids.attachment], ["files", ids.file]] as const) {
      const dl = await get(`/api/x/${key}/${kind}/${fid}/download`);
      expect(dl.status).toBe(200);
      expect(dl.headers.get("content-disposition")).toStartWith("attachment");
      expect(dl.headers.get("x-content-type-options")).toBe("nosniff");
      await dl.arrayBuffer();
    }
  }, 60_000);
});
