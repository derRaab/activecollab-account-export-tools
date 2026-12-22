/**
 * Known exports, their archive databases and running imports.
 *
 * One SQLite file per export at `<buildRoot>/<exportKey>/archive.sqlite`. The registry only opens
 * databases of exports that were opened through the app (recent list) or that a request names by key.
 * It never scans the build folder.
 */
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { SCHEMA_VERSION } from "../import/db";
import { exportKey, IS_COMPILED, validateExportDir } from "../lib/export-dir";

export const KEY_RE = /^[0-9a-f]{12}$/;
const MAX_RECENT = 20;

export interface RecentEntry {
  key: string;
  dir: string;
  openedAt: string;
}

export type ExportStatus = "ready" | "importing" | "error" | "not-imported" | "outdated";

export interface ExportInfo {
  key: string;
  dir: string;
  name: string;
  openedAt: string | null;
  status: ExportStatus;
  /** The export directory still exists and looks complete. */
  dirOk: boolean;
  importedAt: string | null;
  /** Export time (signature timestamp, unix seconds), if imported. */
  exportedAt: number | null;
  /** When the running import started (ISO time), while status is "importing". */
  importStartedAt: string | null;
}

/** Runs an import of `exportDir` into `dbPath`; resolves to true on success. */
export type Importer = (exportDir: string, dbPath: string) => Promise<boolean>;

export class OpenError extends Error {
  constructor(readonly missing: string[]) {
    super("not a complete export directory");
  }
}

export class Registry {
  private dbs = new Map<string, Database>();
  private jobs = new Map<string, { state: "importing" | "error"; startedAt: string }>();
  /** Key of the export opened last (for the unkeyed `/api/attachments/<id>/inline`). */
  active: string | null = null;

  constructor(
    readonly buildRoot: string,
    private importer: Importer,
  ) {
    this.active = this.readRecent()[0]?.key ?? null;
  }

  dbPath(key: string): string {
    return join(this.buildRoot, key, "archive.sqlite");
  }

  private get recentFile() {
    return join(this.buildRoot, "recent.json");
  }

  readRecent(): RecentEntry[] {
    try {
      const v = JSON.parse(readFileSync(this.recentFile, "utf8")) as unknown;
      if (!Array.isArray(v)) return [];
      return v.filter(
        (e): e is RecentEntry => !!e && typeof e === "object" && KEY_RE.test(String(e.key)) && typeof e.dir === "string" && typeof e.openedAt === "string",
      );
    } catch {
      return [];
    }
  }

  private writeRecent(list: RecentEntry[]) {
    mkdirSync(this.buildRoot, { recursive: true });
    const tmp = `${this.recentFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(list.slice(0, MAX_RECENT), null, 2));
    renameSync(tmp, this.recentFile);
  }

  /** The read-only database of an imported export, or null. */
  db(key: string): Database | null {
    if (!KEY_RE.test(key)) return null;
    const cached = this.dbs.get(key);
    if (cached) return cached;
    const path = this.dbPath(key);
    if (!existsSync(path) || this.jobs.get(key)?.state === "importing") return null;
    let db: Database;
    try {
      db = new Database(path, { readonly: true, strict: true });
    } catch {
      return null;
    }
    if (schemaVersion(db) !== SCHEMA_VERSION) {
      db.close();
      return null;
    }
    this.dbs.set(key, db);
    return db;
  }

  private closeDb(key: string) {
    this.dbs.get(key)?.close();
    this.dbs.delete(key);
  }

  info(key: string, dir: string, openedAt: string | null): ExportInfo {
    const job = this.jobs.get(key);
    const base = { key, dir, name: basename(dir), openedAt, dirOk: validateExportDir(dir).ok, importedAt: null, exportedAt: null, importStartedAt: null };
    if (job) return { ...base, status: job.state, importStartedAt: job.state === "importing" ? job.startedAt : null };
    const path = this.dbPath(key);
    if (!existsSync(path)) return { ...base, status: "not-imported" };
    const db = this.db(key);
    if (!db) return { ...base, status: "outdated" };
    const meta = metaOf(db);
    return { ...base, status: "ready", importedAt: meta.imported_at ?? null, exportedAt: Number(meta.export_timestamp_max) || null };
  }

  list(): ExportInfo[] {
    return this.readRecent().map((e) => this.info(e.key, e.dir, e.openedAt));
  }

  /** Info for a key from the recent list, or from its database. */
  infoByKey(key: string): ExportInfo | null {
    if (!KEY_RE.test(key)) return null;
    const recent = this.readRecent().find((e) => e.key === key);
    if (recent) return this.info(key, recent.dir, recent.openedAt);
    const db = this.db(key);
    const dir = db ? metaOf(db).export_dir : undefined;
    return dir ? this.info(key, dir, null) : null;
  }

  /** Open an export: remember it and import it if needed. */
  open(dirInput: string): ExportInfo {
    const dir = resolve(dirInput);
    const check = validateExportDir(dir);
    if (!check.ok) throw new OpenError(check.missing);
    const key = exportKey(dir);
    const openedAt = new Date().toISOString();
    this.writeRecent([{ key, dir, openedAt }, ...this.readRecent().filter((e) => e.key !== key)]);
    this.active = key;
    const info = this.info(key, dir, openedAt);
    if (info.status === "not-imported" || info.status === "outdated" || info.status === "error") this.startImport(key, dir);
    return this.info(key, dir, openedAt);
  }

  /** Re-import an export (e.g. after the export directory changed). */
  reimport(key: string): ExportInfo | null {
    const info = this.infoByKey(key);
    if (!info) return null;
    if (!info.dirOk) throw new OpenError(validateExportDir(info.dir).missing);
    if (info.status !== "importing") this.startImport(key, info.dir);
    return this.infoByKey(key);
  }

  forget(key: string) {
    this.writeRecent(this.readRecent().filter((e) => e.key !== key));
    if (this.active === key) this.active = this.readRecent()[0]?.key ?? null;
  }

  private startImport(key: string, dir: string) {
    this.closeDb(key);
    const startedAt = new Date().toISOString();
    this.jobs.set(key, { state: "importing", startedAt });
    this.importer(dir, this.dbPath(key))
      .catch(() => false)
      .then((ok) => {
        this.closeDb(key);
        if (ok) this.jobs.delete(key);
        else this.jobs.set(key, { state: "error", startedAt });
        // Value-free log line.
        console.log(`import of export ${key}: ${ok ? "done" : "failed"}`);
      });
  }

  /** Resolves when no import is running (used by tests). */
  async idle(): Promise<void> {
    while ([...this.jobs.values()].some((j) => j.state === "importing")) await Bun.sleep(20);
  }

  close() {
    for (const k of [...this.dbs.keys()]) this.closeDb(k);
  }
}

function schemaVersion(db: Database): number | null {
  try {
    const row = db.query<{ value: string }, []>(`SELECT value FROM meta WHERE key = 'schema_version'`).get();
    return row ? Number(row.value) : null;
  } catch {
    return null;
  }
}

export function metaOf(db: Database): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of db.query<{ key: string; value: string }, []>(`SELECT key, value FROM meta`).all()) out[r.key] = r.value;
  return out;
}

/**
 * The import worker as an entrypoint of the single executable, relative to its build root (the repository root,
 * `--root .` in scripts/build-exe.ts). Inside the executable, workers are addressed by that path.
 */
export const COMPILED_WORKER_ENTRY = "src/server/import-worker.ts";
const workerUrl = () => (IS_COMPILED ? `./${COMPILED_WORKER_ENTRY}` : new URL("./import-worker.ts", import.meta.url).href);

/** Default importer: runs the import in a worker so the server stays responsive. */
export const workerImporter: Importer = (exportDir, dbPath) =>
  new Promise((done) => {
    const worker = new Worker(workerUrl());
    worker.onmessage = (e: MessageEvent<{ ok: boolean }>) => {
      done(e.data.ok === true);
      worker.terminate();
    };
    worker.onerror = () => {
      done(false);
      worker.terminate();
    };
    worker.postMessage({ exportDir, dbPath });
  });
