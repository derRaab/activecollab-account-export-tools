/**
 * Import an export directory into one SQLite file with full-text search.
 * Project JSON is read from the zips in memory: nothing is written to the export directory.
 * Repeatable: builds into a temporary file and replaces the previous database atomically.
 * Output is value-free (tables, key paths, counts).
 */
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import secretFieldList from "../../scripts/config/secret-fields.json";
import { buildDirFor, exportKey } from "../lib/export-dir";
import { listSources, readSource, recordsOf } from "../lib/sources";
import { checkProjectZips, type ZipCheckSummary } from "../lib/zip";
import { jsonType } from "../lib/walk";
import { checkCounts, type CountCheck } from "./verify";
import { columnsFor, ENTITIES, ENTITY_BY_NAME, type EntityDef } from "./entities";
import { createSchema, q, SCHEMA_VERSION } from "./db";
import { emptyStats, htmlToText, sanitizeHtml, type SanitizeStats } from "./sanitize";
import { schemas } from "./schemas";
import { obj, safeKey, validate, type Issue } from "./validate";

/** Secret-looking key names (also applied to keys not in the schema). */
export const SECRET_NAME = /(pass(word|wd)?|hash|token|secret|api_?key|salt|session|otp|private_?key|credential|auth|access_?key|cookie)/i;
/** `YYYY-MM/<128 hex>[.ext]` relative to upload/. */
export const LOCATION_RE = /^\d{4}-\d{2}\/[0-9a-f]{128}(\.[A-Za-z0-9]{1,10})?$/;
export const inlineImageUrl = (attachmentId: number) => `/api/attachments/${attachmentId}/inline`;

/** Secret fields from scripts/config/secret-fields.json, bundled at build time (so it is embedded in the executable). */
export function loadSecretFields(): Set<string> {
  return new Set(secretFieldList as string[]);
}

export function dbPathFor(exportDir: string): string {
  return join(buildDirFor(exportDir), "archive.sqlite");
}

/** A location that is safe to serve: matches the pattern and stays inside upload/. */
export function safeLocation(uploadDir: string, location: unknown): string | null {
  if (typeof location !== "string" || !LOCATION_RE.test(location)) return null;
  const abs = resolve(uploadDir, location);
  return abs.startsWith(resolve(uploadDir) + sep) ? location : null;
}

interface Row {
  rec: unknown;
  source: string;
  index: number;
  projectId?: number;
}

export interface ImportResult {
  dbPath: string;
  zips: ZipCheckSummary;
  tables: Record<string, number>;
  rejected: number;
  issues: { entity: string; path: string; kind: string; expected?: string; actual?: string; count: number }[];
  sanitize: SanitizeStats;
  unsafeLocations: number;
  missingFiles: number;
  check: CountCheck;
  ms: number;
}

export interface ImportOptions {
  dbPath?: string;
  secretFields?: Set<string>;
}

export function importExport(exportDir: string, opts: ImportOptions = {}): ImportResult {
  const t0 = performance.now();
  exportDir = resolve(exportDir);
  const dbPath = opts.dbPath ?? dbPathFor(exportDir);
  const secretFields = opts.secretFields ?? loadSecretFields();
  const zips = checkProjectZips(exportDir);
  const uploadDir = join(exportDir, "upload");

  // Load everything (the export is small enough to hold in memory).
  const rows = new Map<string, Row[]>();
  let filesIndex: unknown[] = [];
  for (const s of listSources(exportDir)) {
    const root = readSource(s);
    if (s.entity === "files_index") {
      filesIndex = Array.isArray(root) ? root : [];
      continue;
    }
    const def = ENTITY_BY_NAME.get(s.entity);
    const list = rows.get(s.entity) ?? [];
    if (def?.single) list.push({ rec: root, source: s.label, index: 0, projectId: s.projectId });
    else recordsOf(root).forEach((rec, index) => list.push({ rec, source: s.label, index, projectId: s.projectId }));
    // Files without an entity definition are not imported; the count check reports them.
    rows.set(s.entity, list);
  }

  const tmp = `${dbPath}.tmp`;
  mkdirSync(dirname(dbPath), { recursive: true });
  for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`, `${tmp}-journal`]) rmSync(f, { force: true });
  const db = new Database(tmp, { create: true, strict: true });
  db.run("PRAGMA journal_mode = OFF");
  db.run("PRAGMA synchronous = OFF");
  createSchema(db, secretFields);

  // Issue aggregation
  const issues = new Map<string, { entity: string; path: string; kind: string; expected?: string; actual?: string; count: number; first_source: string; first_index: number }>();
  const addIssue = (entity: string, i: Issue | { path: string; kind: string; expected?: string; actual?: string }, row: { source: string; index: number }) => {
    const k = [entity, i.path, i.kind, i.expected, i.actual].join("\t");
    const e = issues.get(k);
    if (e) e.count++;
    else issues.set(k, { entity, path: i.path, kind: i.kind, expected: i.expected, actual: i.actual, count: 1, first_source: row.source, first_index: row.index });
  };
  const rejectStmt = db.prepare(`INSERT INTO rejected_records (entity, source, record_index, reason, raw) VALUES (?, ?, ?, ?, ?)`);
  let rejected = 0;
  const reject = (entity: string, row: Row, reason: string, raw: string) => {
    rejected++;
    rejectStmt.run(entity, row.source, row.index, reason, raw);
  };

  // Attachments with a servable file (needed to rewrite inline images).
  const localAttachments = new Map<number, string>();
  let unsafeLocations = 0;
  let missingFiles = 0;
  const storedInfo = (rec: Record<string, unknown>): { local: string | null; exists: number } => {
    const local = safeLocation(uploadDir, rec.location);
    if (!local) return { local: null, exists: 0 };
    return { local, exists: existsSync(join(uploadDir, local)) ? 1 : 0 };
  };
  for (const r of rows.get("attachments") ?? []) {
    const rec = r.rec as Record<string, unknown>;
    if (typeof rec?.id !== "number") continue;
    const { local, exists } = storedInfo(rec);
    if (local && exists) localAttachments.set(rec.id, local);
  }

  const sanitizeStats = emptyStats();
  const names = { tasks: new Map<number, string>(), discussions: new Map<number, string>(), notes: new Map<number, string>() };
  const searchStmt = db.prepare(`INSERT INTO search (title, body, entity, record_id, project_id) VALUES (?, ?, ?, ?, ?)`);
  const search = (title: unknown, body: unknown, entity: string, id: unknown, projectId: unknown) => {
    const t = typeof title === "string" ? title : "";
    const b = typeof body === "string" ? body : "";
    if (t || b) searchStmt.run(t, b, entity, typeof id === "number" ? id : null, typeof projectId === "number" ? projectId : null);
  };
  const docs: (() => void)[] = []; // search docs that need names of other records

  const insertAll = db.transaction(() => {
    for (const def of ENTITIES) {
      const cols = columnsFor(def, secretFields);
      const schema = schemas[def.entity];
      const hasId = "id" in schema;
      const stmt = db.prepare(`INSERT INTO ${q(def.table)} (${cols.map((c) => q(c.name)).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
      for (const row of rows.get(def.entity) ?? []) {
        const rec = row.rec;
        if (rec === null || typeof rec !== "object" || Array.isArray(rec)) {
          addIssue(def.entity, { path: "<record>", kind: "wrong-type", expected: "object", actual: jsonType(rec) }, row);
          reject(def.entity, row, "not-an-object", JSON.stringify(rec));
          continue;
        }
        const r = rec as Record<string, unknown>;
        for (const i of validate(r, obj(schema))) addIssue(def.entity, i, row);
        // Strip secrets: configured fields plus any secret-looking key.
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) {
          if (secretFields.has(`${def.entity}.${k}`)) continue;
          if (SECRET_NAME.test(k)) {
            addIssue(def.entity, { path: safeKey(k), kind: "secret-dropped" }, row);
            continue;
          }
          clean[k] = v;
        }
        const raw = JSON.stringify(clean);
        if (hasId && typeof r.id !== "number") {
          reject(def.entity, row, "missing-or-invalid-id", raw);
          continue;
        }
        const projectId = def.entity === "project" ? r.id : (r.project_id ?? row.projectId);
        let bodyHtml: string | null = null;
        if (def.html) {
          const src = typeof r.body_formatted === "string" && r.body_formatted ? r.body_formatted : typeof r.body === "string" ? r.body : "";
          bodyHtml = sanitizeHtml(src, { inlineImage: (id) => (localAttachments.has(id) ? inlineImageUrl(id) : null) }, sanitizeStats);
        }
        const stored = def.stored ? storedInfo(r) : null;
        if (stored && !stored.local) {
          unsafeLocations++;
          addIssue(def.entity, { path: "location", kind: "unsafe-location" }, row);
        } else if (stored && !stored.exists) {
          missingFiles++;
          addIssue(def.entity, { path: "location", kind: "missing-file" }, row);
        }
        const values = cols.map((c) => {
          if (c.field !== undefined) {
            const v = r[c.field];
            if (v === undefined) return null;
            if (typeof v === "boolean") return v ? 1 : 0;
            if (v !== null && typeof v === "object") return JSON.stringify(v);
            return v as string | number | null;
          }
          switch (c.name) {
            case "project_id":
              return typeof projectId === "number" ? projectId : null;
            case "body_html":
              return bodyHtml;
            case "body_text":
              return bodyHtml !== null ? htmlToText(bodyHtml) : null;
            case "local_path":
              return stored?.local ?? null;
            case "file_exists":
              return stored?.exists ?? 0;
            case "raw":
              return raw;
          }
          return null;
        });
        try {
          stmt.run(...values);
        } catch (e) {
          const reason = String(e).includes("UNIQUE") ? "duplicate-id" : "insert-failed";
          addIssue(def.entity, { path: "id", kind: reason }, row);
          reject(def.entity, row, reason, raw);
          continue;
        }
        afterInsert(def, r, typeof projectId === "number" ? projectId : null, bodyHtml);
      }
    }
    for (const d of docs) d();
  });

  const itemStmt = (table: string, fk: string) =>
    db.prepare(`INSERT INTO ${table} (${fk}, id, position, description, quantity, unit_cost, discount_rate, subtotal, discount, first_tax, second_tax, total, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const invoiceItem = itemStmt("invoice_items", "invoice_id");
  const estimateItem = itemStmt("estimate_items", "estimate_id");
  const link = {
    labels: db.prepare(`INSERT INTO task_label_links (task_id, label_id) VALUES (?, ?)`),
    assignees: db.prepare(`INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)`),
    members: db.prepare(`INSERT INTO project_members (project_id, user_id) VALUES (?, ?)`),
    contributors: db.prepare(`INSERT INTO note_contributors (note_id, user_id) VALUES (?, ?)`),
  };
  const ints = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  const scalar = (v: unknown) => (v === null || typeof v === "string" || typeof v === "number" ? v : JSON.stringify(v));

  function afterInsert(def: EntityDef, r: Record<string, unknown>, projectId: number | null, bodyHtml: string | null) {
    const id = r.id as number;
    const text = bodyHtml !== null ? htmlToText(bodyHtml) : "";
    switch (def.entity) {
      case "invoices":
      case "estimates": {
        const items = Array.isArray(r.items) ? r.items : [];
        const stmt = def.entity === "invoices" ? invoiceItem : estimateItem;
        items.forEach((it, pos) => {
          const i = (it ?? {}) as Record<string, unknown>;
          stmt.run(id, scalar(i.id ?? null), pos, scalar(i.description ?? null), scalar(i.quantity ?? null), scalar(i.unit_cost ?? null), scalar(i.discount_rate ?? null), scalar(i.subtotal ?? null), scalar(i.discount ?? null), scalar(i.first_tax ?? null), scalar(i.second_tax ?? null), scalar(i.total ?? null), JSON.stringify(it));
        });
        const itemText = items.map((it) => (it && typeof it === "object" ? String((it as Record<string, unknown>).description ?? "") : "")).join(" ");
        const title = def.entity === "invoices" ? `Invoice ${r.number ?? ""}` : r.name;
        search(title, [r.company_name, r.note, itemText].filter((x) => typeof x === "string").join(" "), def.entity, id, r.project_id ?? null);
        break;
      }
      case "users":
        search([r.first_name, r.last_name].filter(Boolean).join(" "), r.email, "users", id, null);
        break;
      case "companies":
        search(r.name, r.address, "companies", id, null);
        break;
      case "project":
        for (const u of ints(r.member_ids)) link.members.run(id, u);
        search(r.name, text, "projects", id, id);
        break;
      case "task_lists":
        search(r.name, "", "task_lists", id, projectId);
        break;
      case "tasks":
        names.tasks.set(id, String(r.name ?? ""));
        for (const l of ints(r.label_ids)) link.labels.run(id, l);
        for (const u of ints(r.assignee_ids)) link.assignees.run(id, u);
        search(r.name, text, "tasks", id, projectId);
        break;
      case "subtasks":
        search(r.body, "", "subtasks", id, projectId);
        break;
      case "discussions":
        names.discussions.set(id, String(r.name ?? ""));
        search(r.name, text, "discussions", id, projectId);
        break;
      case "notes":
        names.notes.set(id, String(r.name ?? ""));
        for (const u of ints(r.contributors)) link.contributors.run(id, u);
        search(r.name, text, "notes", id, projectId);
        break;
      case "comments":
        docs.push(() => {
          const m = r.parent_type === "Task" ? names.tasks : r.parent_type === "Discussion" ? names.discussions : r.parent_type === "Note" ? names.notes : null;
          search(m?.get(r.parent_id as number) ?? "", text, "comments", id, projectId);
        });
        break;
      case "attachments":
        search(r.name, "", "attachments", id, projectId);
        break;
      case "files":
        search(r.name, "", "project_files", id, projectId);
        break;
      case "time_records":
      case "expenses":
        if (r.summary) search(r.summary, "", def.entity, id, projectId);
        break;
    }
  }

  insertAll();

  // Upload files: index entries, files on disk and the records pointing at them.
  db.transaction(() => {
    const files = new Map<string, { size: number | null; inIndex: boolean; onDisk: boolean; table: string | null; id: number | null }>();
    for (const v of filesIndex) {
      if (typeof v !== "string") {
        addIssue("files_index", { path: "[]", kind: "wrong-type", expected: "string", actual: jsonType(v) }, { source: "upload/files_index.json", index: 0 });
        continue;
      }
      if (!safeLocation(uploadDir, v)) addIssue("files_index", { path: "[]", kind: "unsafe-location" }, { source: "upload/files_index.json", index: 0 });
      files.set(v, { size: null, inIndex: true, onDisk: false, table: null, id: null });
    }
    if (existsSync(uploadDir)) {
      for (const d of readdirSync(uploadDir, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        for (const f of readdirSync(join(uploadDir, d.name))) {
          const p = `${d.name}/${f}`;
          const e = files.get(p) ?? { size: null, inIndex: false, onDisk: false, table: null, id: null };
          e.onDisk = true;
          e.size = statSync(join(uploadDir, p)).size;
          files.set(p, e);
        }
      }
    }
    for (const table of ["attachments", "project_files"]) {
      for (const row of db.query<{ id: number; local_path: string }, []>(`SELECT id, local_path FROM ${table} WHERE local_path IS NOT NULL`).all()) {
        const e = files.get(row.local_path);
        if (e) {
          e.table = table;
          e.id = row.id;
        }
      }
    }
    const st = db.prepare(`INSERT INTO upload_files (path, size, in_index, on_disk, referenced_by_table, referenced_by_id) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const [p, e] of files) if (safeLocation(uploadDir, p)) st.run(p, e.size, e.inIndex ? 1 : 0, e.onDisk ? 1 : 0, e.table, e.id);
  })();

  // People: current users plus former users (id 0, identity only in denormalized fields).
  db.transaction(() => {
    const people = new Map<string, { userId: number | null; names: Map<string, number>; email: string; former: boolean; companyId: number | null; refs: number }>();
    const userEmail = new Map<string, number>();
    for (const u of db.query<{ id: number; first_name: string; last_name: string; email: string; company_id: number }, []>(`SELECT id, first_name, last_name, email, company_id FROM users`).all()) {
      const email = String(u.email ?? "").toLowerCase();
      people.set(`user:${u.id}`, { userId: u.id, names: new Map([[`${u.first_name ?? ""} ${u.last_name ?? ""}`.trim(), 1]]), email, former: false, companyId: u.company_id || null, refs: 0 });
      if (email) userEmail.set(email, u.id);
    }
    for (const list of rows.values()) {
      for (const row of list) {
        const r = row.rec as Record<string, unknown> | null;
        if (!r || typeof r !== "object") continue;
        for (const [k, v] of Object.entries(r)) {
          const m = /^(.*_by|user)_id$/.exec(k);
          if (!m) continue;
          const email = typeof r[`${m[1]}_email`] === "string" ? (r[`${m[1]}_email`] as string).toLowerCase() : "";
          const name = typeof r[`${m[1]}_name`] === "string" ? (r[`${m[1]}_name`] as string) : "";
          if (typeof v === "number" && v > 0) {
            const p = people.get(`user:${v}`);
            if (p) p.refs++;
          } else if (v === 0 && (email || name)) {
            const known = email ? userEmail.get(email) : undefined;
            const key = known !== undefined ? `user:${known}` : email ? `email:${email}` : `name:${name}`;
            const p = people.get(key) ?? { userId: null, names: new Map(), email, former: true, companyId: null, refs: 0 };
            p.refs++;
            if (name) p.names.set(name, (p.names.get(name) ?? 0) + 1);
            people.set(key, p);
          }
        }
      }
    }
    const st = db.prepare(`INSERT INTO people (key, user_id, name, email, is_former, company_id, ref_count) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const [key, p] of people) {
      const name = [...p.names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      st.run(key, p.userId, name, p.email, p.former ? 1 : 0, p.companyId, p.refs);
      if (p.former) search(name, p.email, "people", null, null);
    }
  })();

  // Meta and issues
  const sig = db.query<{ min: number; max: number; v: string }, []>(`SELECT MIN(timestamp) AS min, MAX(timestamp) AS max, GROUP_CONCAT(DISTINCT export_routine_version) AS v FROM signatures`).get();
  const meta: Record<string, string | number> = {
    schema_version: SCHEMA_VERSION,
    export_key: exportKey(exportDir),
    export_dir: exportDir,
    imported_at: new Date().toISOString(),
    export_timestamp_min: sig?.min ?? 0,
    export_timestamp_max: sig?.max ?? 0,
    export_routine_version: sig?.v ?? "",
    secret_fields: JSON.stringify([...secretFields].sort()),
  };
  const metaStmt = db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)`);
  const issueStmt = db.prepare(`INSERT INTO import_issues (entity, path, kind, expected, actual, count, first_source, first_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const [k, v] of Object.entries(meta)) metaStmt.run(k, String(v));
    for (const i of issues.values()) issueStmt.run(i.entity, i.path, i.kind, i.expected ?? null, i.actual ?? null, i.count, i.first_source, i.first_index);
  })();
  db.run("INSERT INTO search(search) VALUES ('optimize')");
  db.run("ANALYZE");

  const tables: Record<string, number> = {};
  for (const { name } of db.query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'search_%' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all())
    tables[name] = db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${q(name)}`).get()!.n;
  db.close();

  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) rmSync(f, { force: true });
  renameSync(tmp, dbPath);

  const check = checkCounts(exportDir, dbPath);
  return {
    dbPath,
    zips,
    tables,
    rejected,
    issues: [...issues.values()].map(({ first_source: _s, first_index: _i, ...rest }) => rest),
    sanitize: sanitizeStats,
    unsafeLocations,
    missingFiles,
    check,
    ms: Math.round(performance.now() - t0),
  };
}
