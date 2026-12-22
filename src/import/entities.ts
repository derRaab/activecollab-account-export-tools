/** Entity registry: how each export file maps to a table. */
import { schemas, type EntityName } from "./schemas";
import type { Spec } from "./validate";

export interface EntityDef {
  entity: EntityName;
  table: string;
  scope: "top" | "project";
  /** Source root is a single object (project.json, signature.json). */
  single?: boolean;
  /** Has body/body_formatted: adds body_html (sanitized) and body_text columns. */
  html?: boolean;
  /** Stored file record (location → upload/): adds local_path and file_exists. */
  stored?: boolean;
}

export const ENTITIES: EntityDef[] = [
  { entity: "users", table: "users", scope: "top" },
  { entity: "companies", table: "companies", scope: "top" },
  { entity: "teams", table: "teams", scope: "top" },
  { entity: "project_categories", table: "project_categories", scope: "top" },
  { entity: "project_labels", table: "project_labels", scope: "top" },
  { entity: "task_labels", table: "task_labels", scope: "top" },
  { entity: "invoices", table: "invoices", scope: "top" },
  { entity: "estimates", table: "estimates", scope: "top" },
  { entity: "project", table: "projects", scope: "project", single: true, html: true },
  { entity: "signature", table: "signatures", scope: "project", single: true },
  { entity: "task_lists", table: "task_lists", scope: "project" },
  { entity: "tasks", table: "tasks", scope: "project", html: true },
  { entity: "subtasks", table: "subtasks", scope: "project" },
  { entity: "assignees", table: "assignees", scope: "project" },
  { entity: "comments", table: "comments", scope: "project", html: true },
  { entity: "reactions", table: "reactions", scope: "project" },
  { entity: "attachments", table: "attachments", scope: "project", stored: true },
  { entity: "files", table: "project_files", scope: "project", stored: true },
  { entity: "folders", table: "folders", scope: "project" },
  { entity: "discussions", table: "discussions", scope: "project", html: true },
  { entity: "notebooks", table: "notebooks", scope: "project" },
  { entity: "notes", table: "notes", scope: "project", html: true },
  { entity: "time_records", table: "time_records", scope: "project" },
  { entity: "expenses", table: "expenses", scope: "project" },
];

export const ENTITY_BY_NAME = new Map(ENTITIES.map((e) => [e.entity as string, e]));

export function sqlType(s: Spec): "INTEGER" | "REAL" | "TEXT" | "" {
  switch (s.t) {
    case "int":
    case "bool":
      return "INTEGER";
    case "num":
      return "REAL";
    case "str":
      return "TEXT";
    case "union": {
      const types = new Set(s.of.filter((x) => x.t !== "null").map(sqlType));
      return types.size === 1 ? [...types][0]! : "";
    }
    case "null":
    case "any":
      return "";
    default:
      return "TEXT"; // arrays/objects as JSON
  }
}

export interface Column {
  name: string;
  type: string;
  /** Source field this column is copied from (undefined for derived columns). */
  field?: string;
}

/** Columns of an entity table, given the secret fields to leave out. */
export function columnsFor(def: EntityDef, secretFields: Set<string>): Column[] {
  const schema = schemas[def.entity];
  const cols: Column[] = [];
  for (const [field, spec] of Object.entries(schema)) {
    if (secretFields.has(`${def.entity}.${field}`)) continue;
    cols.push({ name: field, type: sqlType(spec), field });
  }
  const has = (n: string) => cols.some((c) => c.name === n);
  if (def.scope === "project" && def.entity !== "project" && !has("project_id")) cols.push({ name: "project_id", type: "INTEGER" });
  if (def.html) cols.push({ name: "body_html", type: "TEXT" }, { name: "body_text", type: "TEXT" });
  if (def.stored) cols.push({ name: "local_path", type: "TEXT" }, { name: "file_exists", type: "INTEGER" });
  cols.push({ name: "raw", type: "TEXT" });
  return cols;
}
