/**
 * Full-text search over the FTS5 `search` table.
 * User input never reaches FTS5 syntax: it is split into word tokens, and each token becomes a quoted prefix term.
 * Snippets use control characters as highlight markers, so the client can render them as text plus <mark>.
 */
import type { Ctx, ParentLink } from "./queries";

export const HL_START = "\u0002";
export const HL_END = "\u0003";
const MAX_TOKENS = 12;

/** Search groups shown as filters, and the entities in each. */
export const SEARCH_TYPES = {
  projects: ["projects"],
  tasks: ["tasks", "subtasks", "task_lists"],
  comments: ["comments"],
  discussions: ["discussions"],
  notes: ["notes"],
  files: ["attachments", "project_files"],
  time: ["time_records", "expenses"],
  invoices: ["invoices", "estimates"],
  people: ["users", "people", "companies"],
} as const;
export type SearchType = keyof typeof SEARCH_TYPES;
const TYPE_OF = new Map<string, SearchType>(Object.entries(SEARCH_TYPES).flatMap(([t, es]) => es.map((e) => [e, t as SearchType] as const)));

/** Build a safe FTS5 MATCH expression, or null if the input has no searchable words. */
export function ftsQuery(input: string): string | null {
  const tokens = (input.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_TOKENS);
  if (!tokens.length) return null;
  return tokens.map((t) => `"${t}"*`).join(" ");
}

export interface SearchOptions {
  q: string;
  type?: SearchType;
  project?: number;
  limit?: number;
  offset?: number;
}

/** Where a search hit links to. */
export type SearchTarget =
  | ParentLink
  | { type: "attachment" | "file" | "invoice" | "estimate" | "company"; id: number; name: string; commentId?: undefined }
  | { type: "person"; key: string; name: string; id?: undefined; commentId?: undefined }
  | { type: "task_list"; id: number; projectId: number; name: string; commentId?: undefined };

export interface SearchHit {
  entity: string;
  type: SearchType;
  id: number | null;
  title: string;
  snippet: string;
  projectId: number | null;
  projectName: string | null;
  target: SearchTarget | null;
}

export function search(c: Ctx, o: SearchOptions) {
  const match = ftsQuery(o.q);
  const empty = { total: 0, counts: {} as Partial<Record<SearchType, number>>, hits: [] as SearchHit[] };
  if (!match) return empty;
  const where = ["search MATCH ?"];
  const p: (string | number)[] = [match];
  if (o.project) {
    where.push("project_id = ?");
    p.push(o.project);
  }
  const counts: Partial<Record<SearchType, number>> = {};
  for (const r of c.db.query<{ entity: string; n: number }, (string | number)[]>(`SELECT entity, COUNT(*) AS n FROM search WHERE ${where.join(" AND ")} GROUP BY entity`).all(...p)) {
    const t = TYPE_OF.get(r.entity);
    if (t) counts[t] = (counts[t] ?? 0) + r.n;
  }
  if (o.type) {
    const es = SEARCH_TYPES[o.type];
    where.push(`entity IN (${es.map(() => "?").join(",")})`);
    p.push(...es);
  }
  const total = o.type ? (counts[o.type] ?? 0) : Object.values(counts).reduce((a, b) => a + b, 0);
  const limit = Math.min(Math.max(o.limit ?? 50, 1), 200);
  const offset = Math.max(o.offset ?? 0, 0);
  const rows = c.db
    .query<{ entity: string; record_id: number | null; project_id: number | null; title: string; snip: string; body: string }, (string | number)[]>(
      `SELECT entity, record_id, project_id, highlight(search, 0, ?, ?) AS title, snippet(search, 1, ?, ?, '…', 16) AS snip, body
       FROM search WHERE ${where.join(" AND ")} ORDER BY bm25(search, 5.0, 1.0) LIMIT ? OFFSET ?`,
    )
    .all(HL_START, HL_END, HL_START, HL_END, ...p, limit, offset);
  const projectNames = new Map<number, string>();
  const projectName = (id: number | null) => {
    if (!id) return null;
    if (!projectNames.has(id)) projectNames.set(id, c.db.query<{ name: string }, [number]>(`SELECT name FROM projects WHERE id = ?`).get(id)?.name ?? "");
    return projectNames.get(id) ?? null;
  };
  const hits: SearchHit[] = rows.map((r) => ({
    entity: r.entity,
    type: TYPE_OF.get(r.entity) ?? "projects",
    id: r.record_id,
    title: r.title,
    snippet: r.snip,
    projectId: r.project_id,
    projectName: projectName(r.project_id),
    target: targetOf(c, r.entity, r.record_id, r.title.replaceAll(HL_START, "").replaceAll(HL_END, ""), r.body, r.project_id),
  }));
  return { total, counts, hits };
}

function targetOf(c: Ctx, entity: string, id: number | null, title: string, body: string, projectId: number | null): SearchTarget | null {
  const get = <T>(sql: string, ...p: (number | string)[]) => c.db.query<T, (number | string)[]>(sql).get(...p);
  if (entity === "people") {
    const p = get<{ key: string }>(`SELECT key FROM people WHERE is_former = 1 AND name = ? AND email = ?`, title, body);
    return p ? { type: "person", key: p.key, name: title } : null;
  }
  if (id === null) return null;
  switch (entity) {
    case "projects":
      return { type: "project", id, name: title };
    case "tasks":
      return { type: "task", id, name: title };
    case "discussions":
      return { type: "discussion", id, name: title };
    case "notes":
      return { type: "note", id, name: title };
    case "subtasks": {
      const s = get<{ task_id: number; name: string }>(`SELECT s.task_id, t.name FROM subtasks s JOIN tasks t ON t.id = s.task_id WHERE s.id = ?`, id);
      return s ? { type: "task", id: s.task_id, name: s.name } : null;
    }
    case "task_lists":
      return { type: "task_list", id, projectId: projectId ?? 0, name: title };
    case "comments": {
      const m = get<{ parent_type: string; parent_id: number }>(`SELECT parent_type, parent_id FROM comments WHERE id = ?`, id);
      const type = m?.parent_type === "Task" ? "task" : m?.parent_type === "Discussion" ? "discussion" : m?.parent_type === "Note" ? "note" : null;
      return m && type ? { type, id: m.parent_id, name: title, commentId: id } : null;
    }
    case "attachments":
      return { type: "attachment", id, name: title };
    case "project_files":
      return { type: "file", id, name: title };
    case "time_records":
    case "expenses": {
      const r = get<{ parent_type: string; parent_id: number }>(`SELECT parent_type, parent_id FROM ${entity} WHERE id = ?`, id);
      if (r?.parent_type === "Task") return { type: "task", id: r.parent_id, name: title };
      return projectId ? { type: "project", id: projectId, name: title } : null;
    }
    case "invoices":
      return { type: "invoice", id, name: title };
    case "estimates":
      return { type: "estimate", id, name: title };
    case "users":
      return { type: "person", key: `user:${id}`, name: title };
    case "companies":
      return { type: "company", id, name: title };
  }
  return null;
}
