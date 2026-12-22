import type { Database } from "bun:sqlite";
import { columnsFor, ENTITIES } from "./entities";
import { schemas } from "./schemas";

export const SCHEMA_VERSION = 1;

const q = (n: string) => `"${n.replace(/"/g, '""')}"`;

/** Create all tables, indexes and the full-text index. */
export function createSchema(db: Database, secretFields: Set<string>): void {
  for (const def of ENTITIES) {
    const cols = columnsFor(def, secretFields);
    const hasId = "id" in schemas[def.entity];
    const defs = cols.map((c) => `${q(c.name)} ${c.type}${hasId && c.name === "id" ? " PRIMARY KEY" : ""}${def.entity === "signature" && c.name === "project_id" ? " PRIMARY KEY" : ""}`);
    if (!hasId && def.entity !== "signature") defs.unshift(`"_row" INTEGER PRIMARY KEY`);
    db.run(`CREATE TABLE ${q(def.table)} (${defs.join(", ")})`);
    const names = new Set(cols.map((c) => c.name));
    if (names.has("project_id") && def.entity !== "signature") db.run(`CREATE INDEX ${q(`${def.table}_project`)} ON ${q(def.table)} (project_id)`);
    if (names.has("parent_type")) db.run(`CREATE INDEX ${q(`${def.table}_parent`)} ON ${q(def.table)} (parent_type, parent_id)`);
  }
  db.run(`CREATE INDEX tasks_task_list ON tasks (task_list_id)`);
  db.run(`CREATE INDEX subtasks_task ON subtasks (task_id)`);
  db.run(`CREATE INDEX notes_notebook ON notes (notebook_id)`);

  const item = `"id" INTEGER, "position" INTEGER, "description" TEXT, "quantity" TEXT, "unit_cost" TEXT, "discount_rate" TEXT, "subtotal" TEXT, "discount" TEXT, "first_tax" TEXT, "second_tax" TEXT, "total" TEXT, "raw" TEXT`;
  db.run(`CREATE TABLE invoice_items ("_row" INTEGER PRIMARY KEY, "invoice_id" INTEGER NOT NULL, ${item})`);
  db.run(`CREATE INDEX invoice_items_invoice ON invoice_items (invoice_id)`);
  db.run(`CREATE TABLE estimate_items ("_row" INTEGER PRIMARY KEY, "estimate_id" INTEGER NOT NULL, ${item})`);
  db.run(`CREATE INDEX estimate_items_estimate ON estimate_items (estimate_id)`);

  db.run(`CREATE TABLE task_label_links (task_id INTEGER NOT NULL, label_id INTEGER NOT NULL)`);
  db.run(`CREATE INDEX task_label_links_task ON task_label_links (task_id)`);
  db.run(`CREATE INDEX task_label_links_label ON task_label_links (label_id)`);
  db.run(`CREATE TABLE task_assignees (task_id INTEGER NOT NULL, user_id INTEGER NOT NULL)`);
  db.run(`CREATE INDEX task_assignees_task ON task_assignees (task_id)`);
  db.run(`CREATE INDEX task_assignees_user ON task_assignees (user_id)`);
  db.run(`CREATE TABLE project_members (project_id INTEGER NOT NULL, user_id INTEGER NOT NULL)`);
  db.run(`CREATE INDEX project_members_project ON project_members (project_id)`);
  db.run(`CREATE TABLE note_contributors (note_id INTEGER NOT NULL, user_id INTEGER NOT NULL)`);

  db.run(`CREATE TABLE upload_files (path TEXT PRIMARY KEY, size INTEGER, in_index INTEGER NOT NULL, on_disk INTEGER NOT NULL, referenced_by_table TEXT, referenced_by_id INTEGER)`);
  db.run(`CREATE TABLE people (key TEXT PRIMARY KEY, user_id INTEGER, name TEXT, email TEXT, is_former INTEGER NOT NULL, company_id INTEGER, ref_count INTEGER NOT NULL)`);
  db.run(`CREATE INDEX people_email ON people (email)`);

  db.run(`CREATE TABLE rejected_records (entity TEXT NOT NULL, source TEXT NOT NULL, record_index INTEGER NOT NULL, reason TEXT NOT NULL, raw TEXT)`);
  db.run(`CREATE TABLE import_issues (entity TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, expected TEXT, actual TEXT, count INTEGER NOT NULL, first_source TEXT, first_index INTEGER)`);
  db.run(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)`);

  db.run(`CREATE VIRTUAL TABLE search USING fts5(title, body, entity UNINDEXED, record_id UNINDEXED, project_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')`);
}

export { q };
