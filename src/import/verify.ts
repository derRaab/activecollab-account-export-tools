/** Count check: source records (re-read independently) against imported rows. */
import { Database } from "bun:sqlite";
import { listSources, readSource, recordsOf } from "../lib/sources";
import { ENTITY_BY_NAME } from "./entities";

export interface CountRow {
  what: string;
  source: number;
  imported: number;
  rejected: number;
  ok: boolean;
}
export interface CountCheck {
  ok: boolean;
  rows: CountRow[];
}

export function checkCounts(exportDir: string, dbPath: string): CountCheck {
  const source = new Map<string, number>();
  const add = (k: string, n: number) => source.set(k, (source.get(k) ?? 0) + n);
  const arrLen = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  for (const s of listSources(exportDir)) {
    const root = readSource(s);
    const def = ENTITY_BY_NAME.get(s.entity);
    if (s.entity === "files_index") {
      add("upload_files (in files_index)", arrLen(root));
      continue;
    }
    if (!def) {
      add(`unknown source: ${s.entity}`, 1);
      continue;
    }
    const recs = def.single ? [root] : recordsOf(root);
    add(def.table, recs.length);
    for (const r of recs) {
      const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
      if (s.entity === "invoices") add("invoice_items", arrLen(o.items));
      if (s.entity === "estimates") add("estimate_items", arrLen(o.items));
      if (s.entity === "tasks") {
        add("task_label_links", arrLen(o.label_ids));
        add("task_assignees", arrLen(o.assignee_ids));
      }
      if (s.entity === "project") add("project_members", arrLen(o.member_ids));
      if (s.entity === "notes") add("note_contributors", arrLen(o.contributors));
    }
  }
  const db = new Database(dbPath, { readonly: true });
  const count = (sql: string, ...p: string[]) => db.query<{ n: number }, string[]>(sql).get(...p)!.n;
  const tableOf = new Map([...ENTITY_BY_NAME.values()].map((d) => [d.table, d.entity as string]));
  const rows: CountRow[] = [];
  for (const [what, n] of source) {
    let imported = 0;
    let rejected = 0;
    if (what.startsWith("unknown source")) imported = 0;
    else if (what === "upload_files (in files_index)") imported = count(`SELECT COUNT(*) AS n FROM upload_files WHERE in_index = 1`);
    else {
      imported = count(`SELECT COUNT(*) AS n FROM "${what}"`);
      const entity = tableOf.get(what);
      if (entity) rejected = count(`SELECT COUNT(*) AS n FROM rejected_records WHERE entity = ?`, entity);
    }
    rows.push({ what, source: n, imported, rejected, ok: imported + rejected === n });
  }
  db.close();
  rows.sort((a, b) => a.what.localeCompare(b.what));
  return { ok: rows.every((r) => r.ok), rows };
}
