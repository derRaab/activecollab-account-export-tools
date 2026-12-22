/**
 * Read-only queries against an archive database (schema: docs/database.md).
 * Every function returns plain JSON for the API. Only `body_html` (sanitized at import) is HTML;
 * every other string is text and must be rendered as text.
 */
import type { Database } from "bun:sqlite";
import { metaOf } from "./registry";

export interface Ctx {
  db: Database;
  key: string;
  users: Map<number, { name: string; email: string }>;
  emails: Map<string, number>;
}

const ctxCache = new WeakMap<Database, Ctx>();

export function ctxFor(db: Database, key: string): Ctx {
  const hit = ctxCache.get(db);
  if (hit) return hit;
  const users = new Map<number, { name: string; email: string }>();
  const emails = new Map<string, number>();
  for (const u of db.query<{ id: number; first_name: string; last_name: string; email: string }, []>(`SELECT id, first_name, last_name, email FROM users`).all()) {
    const email = (u.email ?? "").toLowerCase();
    users.set(u.id, { name: `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim(), email });
    if (email) emails.set(email, u.id);
  }
  const ctx = { db, key, users, emails };
  ctxCache.set(db, ctx);
  return ctx;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Bind = string | number | null;
const all = <T>(c: Ctx, sql: string, ...p: Bind[]) => c.db.query<T, Bind[]>(sql).all(...p);
const one = <T>(c: Ctx, sql: string, ...p: Bind[]) => c.db.query<T, Bind[]>(sql).get(...p) ?? null;

/** A person as referenced by a record: current user (by id or known email) or former user. */
export interface PersonRef {
  /** `people.key`, for links; null when nothing identifies the person. */
  key: string | null;
  name: string;
  email: string;
  former: boolean;
}

export function personRef(c: Ctx, id: number | null | undefined, name?: string | null, email?: string | null): PersonRef | null {
  if (id && id > 0) {
    const u = c.users.get(id);
    return { key: `user:${id}`, name: u?.name || name || `User #${id}`, email: u?.email ?? email ?? "", former: false };
  }
  const e = (email ?? "").toLowerCase();
  if (!e && !name) return null;
  const known = e ? c.emails.get(e) : undefined;
  if (known !== undefined) return personRef(c, known, name, email);
  return { key: e ? `email:${e}` : `name:${name}`, name: name || e, email: e, former: true };
}

const by = (c: Ctx, r: Record<string, unknown>, prefix: string): PersonRef | null =>
  personRef(c, r[`${prefix}_id`] as number, r[`${prefix}_name`] as string, r[`${prefix}_email`] as string);

export function ids(json: unknown): number[] {
  if (typeof json !== "string") return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : [];
  } catch {
    return [];
  }
}

const bool = (v: unknown) => v === 1 || v === true;

/** Point inline images at the keyed attachment route of this export. */
export function keyedHtml(c: Ctx, html: string | null): string {
  return (html ?? "").replace(/src="\/api\/attachments\/(\d+)\/inline"/g, (_m, id: string) => `src="/api/x/${c.key}/attachments/${id}/inline"`);
}

function rawOf(v: unknown): Record<string, unknown> {
  if (typeof v !== "string") return {};
  try {
    const o = JSON.parse(v) as unknown;
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const inList = (n: number[]) => (n.length ? n.map(() => "?").join(",") : "NULL");

function countBy(c: Ctx, sql: string, ...p: Bind[]): Map<number, number> {
  return new Map(all<{ k: number; n: number }>(c, sql, ...p).map((r) => [r.k, r.n]));
}

// ─── Account ──────────────────────────────────────────────────────────────────

export function overview(c: Ctx) {
  const meta = metaOf(c.db);
  const count = (t: string) => one<{ n: number }>(c, `SELECT COUNT(*) AS n FROM ${t}`)?.n ?? 0;
  return {
    key: c.key,
    exportDir: meta.export_dir ?? "",
    importedAt: meta.imported_at ?? "",
    exportedAt: Number(meta.export_timestamp_max) || 0,
    routineVersion: meta.export_routine_version ?? "",
    counts: {
      projects: count("projects"),
      tasks: count("tasks"),
      discussions: count("discussions"),
      notes: count("notes"),
      comments: count("comments"),
      attachments: count("attachments"),
      files: count("project_files"),
      timeRecords: count("time_records"),
      expenses: count("expenses"),
      invoices: count("invoices"),
      estimates: count("estimates"),
      people: count("people"),
      companies: count("companies"),
      orphanedFiles: count("upload_files WHERE referenced_by_table IS NULL"),
      importIssues: count("import_issues"),
      rejected: count("rejected_records"),
    },
  };
}

export function lookups(c: Ctx) {
  return {
    categories: all<{ id: number; name: string }>(c, `SELECT id, name FROM project_categories ORDER BY name COLLATE NOCASE`),
    projectLabels: all<{ id: number; name: string; color: string }>(c, `SELECT id, name, color FROM project_labels ORDER BY name COLLATE NOCASE`),
    taskLabels: all<{ id: number; name: string; color: string }>(c, `SELECT id, name, color FROM task_labels ORDER BY name COLLATE NOCASE`),
    companies: all<{ id: number; name: string; is_archived: number }>(c, `SELECT id, name, is_archived FROM companies ORDER BY name COLLATE NOCASE`),
    users: all<{ id: number; first_name: string; last_name: string; email: string; type: string; company_id: number; is_archived: number }>(
      c,
      `SELECT id, first_name, last_name, email, type, company_id, is_archived FROM users ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE`,
    ).map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), email: u.email, type: u.type, companyId: u.company_id, archived: bool(u.is_archived) })),
  };
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export interface ProjectFilter {
  q?: string;
  status?: "active" | "completed" | "all";
  category?: number;
  label?: number;
  company?: number;
}

const likeEscape = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export function projects(c: Ctx, f: ProjectFilter = {}) {
  const where: string[] = [];
  const p: Bind[] = [];
  if (f.status === "active") where.push("p.is_completed = 0");
  if (f.status === "completed") where.push("p.is_completed = 1");
  for (const [col, v] of [["category_id", f.category], ["label_id", f.label], ["company_id", f.company]] as const) {
    if (v === undefined) continue;
    where.push(`p.${col} = ?`);
    p.push(v);
  }
  const q = f.q?.trim();
  if (q) {
    where.push(`(p.name LIKE ? ESCAPE '\\' OR CAST(p.project_number AS TEXT) = ?)`);
    p.push(likeEscape(q), q);
  }
  const rows = all<Record<string, unknown>>(
    c,
    `SELECT p.id, p.name, p.project_number, p.is_completed, p.completed_on, p.category_id, p.label_id, p.company_id, p.leader_id, p.created_on, p.updated_on,
       (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS tasks,
       (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.is_completed = 0) AS open_tasks,
       (SELECT MAX(x) FROM (SELECT MAX(updated_on) AS x FROM tasks t WHERE t.project_id = p.id UNION ALL SELECT MAX(created_on) FROM comments m WHERE m.project_id = p.id UNION ALL SELECT p.updated_on)) AS last_activity
     FROM projects p ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY p.is_completed, last_activity DESC, p.name COLLATE NOCASE`,
    ...p,
  );
  return rows.map((r) => ({
    id: r.id as number,
    name: r.name as string,
    number: r.project_number as number,
    completed: bool(r.is_completed),
    completedOn: r.completed_on as number,
    categoryId: r.category_id as number,
    labelId: r.label_id as number,
    companyId: r.company_id as number,
    leader: personRef(c, r.leader_id as number),
    createdOn: r.created_on as number,
    lastActivity: (r.last_activity as number) ?? 0,
    tasks: r.tasks as number,
    openTasks: r.open_tasks as number,
  }));
}

export function projectDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM projects WHERE id = ?`, id);
  if (!r) return null;
  const n = (sql: string) => one<{ n: number }>(c, sql, id)?.n ?? 0;
  const members = all<{ user_id: number }>(c, `SELECT user_id FROM project_members WHERE project_id = ?`, id)
    .map((m) => personRef(c, m.user_id))
    .filter((x): x is PersonRef => !!x)
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    id,
    name: r.name as string,
    number: r.project_number as number,
    email: r.email as string,
    completed: bool(r.is_completed),
    trackingEnabled: bool(r.is_tracking_enabled),
    categoryId: r.category_id as number,
    labelId: r.label_id as number,
    companyId: r.company_id as number,
    currencyId: r.currency_id as number,
    leader: personRef(c, r.leader_id as number),
    members,
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    updated: { on: r.updated_on as number, by: by(c, r, "updated_by") },
    completedInfo: { on: r.completed_on as number, by: by(c, r, "completed_by") },
    bodyHtml: keyedHtml(c, r.body_html as string),
    counts: {
      tasks: n(`SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?`),
      openTasks: n(`SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND is_completed = 0`),
      discussions: n(`SELECT COUNT(*) AS n FROM discussions WHERE project_id = ?`),
      notes: n(`SELECT COUNT(*) AS n FROM notes WHERE project_id = ?`),
      files: n(`SELECT COUNT(*) AS n FROM project_files WHERE project_id = ?`),
      attachments: n(`SELECT COUNT(*) AS n FROM attachments WHERE project_id = ?`),
      comments: n(`SELECT COUNT(*) AS n FROM comments WHERE project_id = ?`),
      timeRecords: n(`SELECT COUNT(*) AS n FROM time_records WHERE project_id = ?`),
      expenses: n(`SELECT COUNT(*) AS n FROM expenses WHERE project_id = ?`),
    },
    hours: one<{ h: number }>(c, `SELECT COALESCE(SUM(value), 0) AS h FROM time_records WHERE project_id = ?`, id)?.h ?? 0,
    expenseTotal: one<{ h: number }>(c, `SELECT COALESCE(SUM(value), 0) AS h FROM expenses WHERE project_id = ?`, id)?.h ?? 0,
    invoices: all<{ id: number; number: string; total: string }>(c, `SELECT id, number, total FROM invoices WHERE project_id = ? ORDER BY issued_on`, id),
    raw: rawOf(r.raw),
  };
}

const projectName = (c: Ctx, id: number | null | undefined) => (id ? (one<{ name: string }>(c, `SELECT name FROM projects WHERE id = ?`, id)?.name ?? null) : null);

export function projectTasks(c: Ctx, id: number) {
  if (!projectName(c, id)) return null;
  const tasks = all<Record<string, unknown>>(
    c,
    `SELECT id, name, task_number, task_list_id, label_ids, assignee_ids, due_on, start_on, is_completed, is_important, is_hidden_from_clients, completed_on, created_on, position FROM tasks WHERE project_id = ? ORDER BY position, id`,
    id,
  );
  const comments = countBy(c, `SELECT parent_id AS k, COUNT(*) AS n FROM comments WHERE parent_type = 'Task' AND project_id = ? GROUP BY parent_id`, id);
  const files = countBy(c, `SELECT parent_id AS k, COUNT(*) AS n FROM attachments WHERE parent_type = 'Task' AND project_id = ? GROUP BY parent_id`, id);
  const subtasks = new Map(
    all<{ k: number; n: number; done: number }>(c, `SELECT task_id AS k, COUNT(*) AS n, SUM(is_completed) AS done FROM subtasks WHERE project_id = ? GROUP BY task_id`, id).map((r) => [r.k, r]),
  );
  const listIds = [...new Set([...all<{ id: number }>(c, `SELECT id FROM task_lists WHERE project_id = ?`, id).map((r) => r.id), ...tasks.map((t) => t.task_list_id as number)])];
  const lists = all<Record<string, unknown>>(c, `SELECT id, name, project_id, is_completed, position, start_on, due_on FROM task_lists WHERE id IN (${inList(listIds)}) ORDER BY position, id`, ...listIds);
  const out = lists.map((l) => ({
    id: l.id as number,
    name: l.name as string,
    completed: bool(l.is_completed),
    /** The list belongs to another project (tasks moved between projects). */
    foreignProject: (l.project_id as number) !== id ? { id: l.project_id as number, name: projectName(c, l.project_id as number) } : null,
    tasks: [] as ReturnType<typeof taskRow>[],
  }));
  const byId = new Map(out.map((l) => [l.id, l]));
  const orphan = { id: 0, name: "", completed: false, foreignProject: null, tasks: [] as ReturnType<typeof taskRow>[] };
  function taskRow(t: Record<string, unknown>) {
    const tid = t.id as number;
    const st = subtasks.get(tid);
    return {
      id: tid,
      name: t.name as string,
      number: t.task_number as number,
      completed: bool(t.is_completed),
      important: bool(t.is_important),
      hiddenFromClients: bool(t.is_hidden_from_clients),
      dueOn: t.due_on as number,
      completedOn: t.completed_on as number,
      labelIds: ids(t.label_ids),
      assignees: ids(t.assignee_ids)
        .map((u) => personRef(c, u))
        .filter((x): x is PersonRef => !!x),
      comments: comments.get(tid) ?? 0,
      attachments: files.get(tid) ?? 0,
      subtasks: st?.n ?? 0,
      subtasksDone: st?.done ?? 0,
    };
  }
  for (const t of tasks) (byId.get(t.task_list_id as number) ?? orphan).tasks.push(taskRow(t));
  if (orphan.tasks.length) out.push(orphan);
  return { lists: out };
}

export function projectDiscussions(c: Ctx, id: number) {
  if (!projectName(c, id)) return null;
  return all<Record<string, unknown>>(
    c,
    `SELECT d.id, d.name, d.is_archived, d.is_hidden_from_clients, d.created_on, d.created_by_id, d.created_by_name, d.created_by_email,
       (SELECT COUNT(*) FROM comments m WHERE m.parent_type = 'Discussion' AND m.parent_id = d.id) AS comments,
       (SELECT MAX(created_on) FROM comments m WHERE m.parent_type = 'Discussion' AND m.parent_id = d.id) AS last_comment
     FROM discussions d WHERE d.project_id = ? ORDER BY COALESCE(last_comment, d.created_on) DESC`,
    id,
  ).map((d) => ({
    id: d.id as number,
    name: d.name as string,
    archived: bool(d.is_archived),
    hiddenFromClients: bool(d.is_hidden_from_clients),
    created: { on: d.created_on as number, by: by(c, d, "created_by") },
    comments: d.comments as number,
    lastActivity: ((d.last_comment as number) ?? d.created_on) as number,
  }));
}

export function projectNotes(c: Ctx, id: number) {
  if (!projectName(c, id)) return null;
  const notebooks = all<{ id: number; name: string }>(c, `SELECT id, name FROM notebooks WHERE project_id = ? ORDER BY position, id`, id);
  const notes = all<Record<string, unknown>>(
    c,
    `SELECT n.id, n.name, n.notebook_id, n.updated_on, n.created_on, n.created_by_id, n.created_by_name, n.created_by_email,
       (SELECT COUNT(*) FROM comments m WHERE m.parent_type = 'Note' AND m.parent_id = n.id) AS comments
     FROM notes n WHERE n.project_id = ? ORDER BY n.position, n.id`,
    id,
  ).map((n) => ({
    id: n.id as number,
    name: n.name as string,
    notebookId: n.notebook_id as number,
    updatedOn: n.updated_on as number,
    created: { on: n.created_on as number, by: by(c, n, "created_by") },
    comments: n.comments as number,
  }));
  return { notebooks, notes };
}

export interface FileRow {
  id: number;
  kind: "attachment" | "file";
  name: string;
  mimeType: string;
  size: number;
  available: boolean;
  created: { on: number; by: PersonRef | null };
  /** Where an attachment lives (task, discussion or note, possibly via a comment). */
  parent: ParentLink | null;
}

export interface ParentLink {
  type: "task" | "discussion" | "note" | "project";
  id: number;
  name: string;
  commentId?: number;
}

/** Resolve a polymorphic parent to a linkable record (comments resolve to their own parent). */
function parentLink(c: Ctx, type: string, id: number): ParentLink | null {
  switch (type) {
    case "Task": {
      const t = one<{ name: string }>(c, `SELECT name FROM tasks WHERE id = ?`, id);
      return t ? { type: "task", id, name: t.name } : null;
    }
    case "Discussion": {
      const t = one<{ name: string }>(c, `SELECT name FROM discussions WHERE id = ?`, id);
      return t ? { type: "discussion", id, name: t.name } : null;
    }
    case "Note": {
      const t = one<{ name: string }>(c, `SELECT name FROM notes WHERE id = ?`, id);
      return t ? { type: "note", id, name: t.name } : null;
    }
    case "Project": {
      const n = projectName(c, id);
      return n !== null ? { type: "project", id, name: n } : null;
    }
    case "Comment": {
      const m = one<{ parent_type: string; parent_id: number }>(c, `SELECT parent_type, parent_id FROM comments WHERE id = ?`, id);
      const p = m ? parentLink(c, m.parent_type, m.parent_id) : null;
      return p ? { ...p, commentId: id } : null;
    }
  }
  return null;
}

function fileRow(c: Ctx, r: Record<string, unknown>, kind: "attachment" | "file"): FileRow {
  return {
    id: r.id as number,
    kind,
    name: r.name as string,
    mimeType: r.mime_type as string,
    size: r.size as number,
    available: r.local_path !== null && bool(r.file_exists),
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    parent: kind === "attachment" ? parentLink(c, r.parent_type as string, r.parent_id as number) : null,
  };
}

const FILE_COLS = `id, name, mime_type, size, local_path, file_exists, created_on, created_by_id, created_by_name, created_by_email`;

export function projectFiles(c: Ctx, id: number) {
  if (!projectName(c, id)) return null;
  return {
    files: all<Record<string, unknown>>(c, `SELECT ${FILE_COLS} FROM project_files WHERE project_id = ? ORDER BY created_on DESC, id`, id).map((r) => fileRow(c, r, "file")),
    attachments: all<Record<string, unknown>>(c, `SELECT ${FILE_COLS}, parent_type, parent_id FROM attachments WHERE project_id = ? ORDER BY created_on DESC, id`, id).map((r) =>
      fileRow(c, r, "attachment"),
    ),
  };
}

function tracked(c: Ctx, table: "time_records" | "expenses", where: string, ...p: Bind[]) {
  return all<Record<string, unknown>>(c, `SELECT * FROM ${table} WHERE ${where} ORDER BY record_date DESC, id DESC`, ...p).map((r) => ({
    id: r.id as number,
    recordDate: r.record_date as number,
    value: r.value as number,
    summary: r.summary as string,
    billableStatus: r.billable_status as number,
    typeId: (table === "time_records" ? r.job_type_id : r.category_id) as number,
    user: by(c, r, "user"),
    parent: r.parent_type === "Task" ? parentLink(c, "Task", r.parent_id as number) : null,
    projectId: r.project_id as number,
  }));
}

export function projectTracked(c: Ctx, id: number, table: "time_records" | "expenses") {
  if (!projectName(c, id)) return null;
  return tracked(c, table, "project_id = ?", id);
}

// ─── Tasks, discussions, notes ────────────────────────────────────────────────

const REACTION_LABEL: Record<string, string> = {
  ThumbsUpReaction: "👍",
  HeartReaction: "❤️",
  ApplauseReaction: "👏",
  PartyReaction: "🎉",
  SmileReaction: "😄",
};

function commentsOf(c: Ctx, parentType: string, parentId: number) {
  const rows = all<Record<string, unknown>>(c, `SELECT * FROM comments WHERE parent_type = ? AND parent_id = ? ORDER BY created_on, id`, parentType, parentId);
  const cids = rows.map((r) => r.id as number);
  const atts = all<Record<string, unknown>>(c, `SELECT ${FILE_COLS}, parent_id FROM attachments WHERE parent_type = 'Comment' AND parent_id IN (${inList(cids)}) ORDER BY id`, ...cids);
  const reactions = all<Record<string, unknown>>(c, `SELECT * FROM reactions WHERE parent_type = 'Comment' AND parent_id IN (${inList(cids)}) ORDER BY created_on, id`, ...cids);
  return rows.map((r) => {
    const cid = r.id as number;
    const groups = new Map<string, PersonRef[]>();
    for (const x of reactions.filter((x) => x.parent_id === cid)) {
      const list = groups.get(x.type as string) ?? [];
      const p = by(c, x, "created_by");
      if (p) list.push(p);
      groups.set(x.type as string, list);
    }
    return {
      id: cid,
      bodyHtml: keyedHtml(c, r.body_html as string),
      created: { on: r.created_on as number, by: by(c, r, "created_by") },
      updatedOn: r.updated_on as number,
      attachments: atts.filter((a) => a.parent_id === cid).map((a) => ({ ...fileRow(c, a, "attachment"), parent: null })),
      reactions: [...groups].map(([type, people]) => ({ type, label: REACTION_LABEL[type] ?? type, people })),
    };
  });
}

export function taskDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM tasks WHERE id = ?`, id);
  if (!r) return null;
  const list = one<{ id: number; name: string; project_id: number }>(c, `SELECT id, name, project_id FROM task_lists WHERE id = ?`, r.task_list_id as number);
  const labelIds = ids(r.label_ids);
  return {
    id,
    name: r.name as string,
    number: r.task_number as number,
    project: { id: r.project_id as number, name: projectName(c, r.project_id as number) ?? "" },
    list: list ? { id: list.id, name: list.name, foreignProject: list.project_id !== r.project_id ? { id: list.project_id, name: projectName(c, list.project_id) } : null } : null,
    completed: bool(r.is_completed),
    important: bool(r.is_important),
    hiddenFromClients: bool(r.is_hidden_from_clients),
    startOn: r.start_on as number,
    dueOn: r.due_on as number,
    estimate: r.estimate as string,
    labels: all<{ id: number; name: string; color: string }>(c, `SELECT id, name, color FROM task_labels WHERE id IN (${inList(labelIds)})`, ...labelIds),
    assignees: ids(r.assignee_ids)
      .map((u) => personRef(c, u))
      .filter((x): x is PersonRef => !!x),
    estimates: all<Record<string, unknown>>(c, `SELECT user_id, estimate FROM assignees WHERE parent_type = 'Task' AND parent_id = ?`, id).map((a) => ({
      user: personRef(c, a.user_id as number),
      hours: a.estimate as number,
    })),
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    completedInfo: { on: r.completed_on as number, by: by(c, r, "completed_by") },
    updatedOn: r.updated_on as number,
    bodyHtml: keyedHtml(c, r.body_html as string),
    subtasks: all<Record<string, unknown>>(c, `SELECT * FROM subtasks WHERE task_id = ? ORDER BY position, id`, id).map((s) => ({
      id: s.id as number,
      body: s.body as string,
      completed: bool(s.is_completed),
      dueOn: s.due_on as number,
      assignee: personRef(c, s.assignee_id as number | null),
      created: { on: s.created_on as number, by: by(c, s, "created_by") },
      completedInfo: { on: s.completed_on as number, by: by(c, s, "completed_by") },
    })),
    attachments: all<Record<string, unknown>>(c, `SELECT ${FILE_COLS}, parent_type, parent_id FROM attachments WHERE parent_type = 'Task' AND parent_id = ? ORDER BY id`, id).map((a) => ({
      ...fileRow(c, a, "attachment"),
      parent: null,
    })),
    comments: commentsOf(c, "Task", id),
    timeRecords: tracked(c, "time_records", "parent_type = 'Task' AND parent_id = ?", id),
    expenses: tracked(c, "expenses", "parent_type = 'Task' AND parent_id = ?", id),
    raw: rawOf(r.raw),
  };
}

export function discussionDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM discussions WHERE id = ?`, id);
  if (!r) return null;
  return {
    id,
    name: r.name as string,
    project: { id: r.project_id as number, name: projectName(c, r.project_id as number) ?? "" },
    archived: bool(r.is_archived),
    hiddenFromClients: bool(r.is_hidden_from_clients),
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    updatedOn: r.updated_on as number,
    bodyHtml: keyedHtml(c, r.body_html as string),
    comments: commentsOf(c, "Discussion", id),
    raw: rawOf(r.raw),
  };
}

export function noteDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM notes WHERE id = ?`, id);
  if (!r) return null;
  return {
    id,
    name: r.name as string,
    project: { id: r.project_id as number, name: projectName(c, r.project_id as number) ?? "" },
    notebook: one<{ id: number; name: string }>(c, `SELECT id, name FROM notebooks WHERE id = ?`, r.notebook_id as number),
    hiddenFromClients: bool(r.is_hidden_from_clients),
    contributors: ids(r.contributors)
      .map((u) => personRef(c, u))
      .filter((x): x is PersonRef => !!x),
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    updatedOn: r.updated_on as number,
    bodyHtml: keyedHtml(c, r.body_html as string),
    comments: commentsOf(c, "Note", id),
    raw: rawOf(r.raw),
  };
}

// ─── Files ────────────────────────────────────────────────────────────────────

export function storedFileDetail(c: Ctx, kind: "attachment" | "file", id: number) {
  const table = kind === "attachment" ? "attachments" : "project_files";
  const r = one<Record<string, unknown>>(c, `SELECT * FROM ${table} WHERE id = ?`, id);
  if (!r) return null;
  return {
    ...fileRow(c, r, kind),
    md5: r.md5 as string,
    project: { id: r.project_id as number, name: projectName(c, r.project_id as number) ?? "" },
    raw: rawOf(r.raw),
  };
}

/** What the file server needs: the stored path and the declared type. Never taken from the request. */
export function storedFileLocation(c: Ctx, kind: "attachment" | "file", id: number) {
  const table = kind === "attachment" ? "attachments" : "project_files";
  return one<{ name: string; mime_type: string; local_path: string | null }>(c, `SELECT name, mime_type, local_path FROM ${table} WHERE id = ?`, id);
}

/**
 * Orphaned uploads: files in upload/ or files_index.json that no attachment or project file points to.
 * `detect` gives the type of a file on disk (sniffed from its content, there is no declared type), or null if
 * it can't be served.
 */
export function orphanedFiles(c: Ctx, detect: (path: string) => string | null) {
  return all<{ path: string; size: number | null; in_index: number; on_disk: number }>(
    c,
    `SELECT path, size, in_index, on_disk FROM upload_files WHERE referenced_by_table IS NULL ORDER BY path`,
  ).map((r) => {
    const [month = "", name = ""] = r.path.split("/");
    const type = r.on_disk ? detect(r.path) : null;
    return { path: r.path, month, name, size: r.size ?? 0, inIndex: bool(r.in_index), onDisk: bool(r.on_disk), available: type !== null, type: type ?? "" };
  });
}

/** An orphaned upload that is on disk, by its exact path in `upload_files` (the request only selects a row). */
export function orphanedFileLocation(c: Ctx, path: string) {
  return one<{ path: string }>(c, `SELECT path FROM upload_files WHERE path = ? AND referenced_by_table IS NULL AND on_disk = 1`, path);
}

// ─── Invoices and estimates ───────────────────────────────────────────────────

export function invoices(c: Ctx) {
  return all<Record<string, unknown>>(
    c,
    `SELECT id, number, company_name, project_id, issued_on, due_on, sent_on, closed_on, is_canceled, total, balance_due, paid_amount FROM invoices ORDER BY issued_on DESC, id DESC`,
  ).map((r) => ({
    id: r.id as number,
    number: r.number as string,
    companyName: r.company_name as string,
    projectId: (r.project_id as number | null) || null,
    issuedOn: r.issued_on as string,
    dueOn: r.due_on as string,
    status: invoiceStatus(r),
    total: r.total as string,
    balanceDue: r.balance_due as string,
    paidAmount: r.paid_amount as string,
  }));
}

function invoiceStatus(r: Record<string, unknown>): "canceled" | "closed" | "sent" | "draft" {
  if (bool(r.is_canceled)) return "canceled";
  if ((r.closed_on as number) > 0) return "closed";
  if (r.sent_on) return "sent";
  return "draft";
}

const ITEM_COLS = `id, position, description, quantity, unit_cost, discount_rate, subtotal, discount, first_tax, second_tax, total`;

export function invoiceDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM invoices WHERE id = ?`, id);
  if (!r) return null;
  const pid = (r.project_id as number | null) || null;
  return {
    id,
    number: r.number as string,
    purchaseOrderNumber: (r.purchase_order_number as string | null) ?? "",
    status: invoiceStatus(r),
    companyName: r.company_name as string,
    companyAddress: r.company_address as string,
    project: pid ? { id: pid, name: projectName(c, pid) } : null,
    issuedOn: r.issued_on as string,
    dueOn: r.due_on as string,
    sentOn: (r.sent_on as string | null) ?? "",
    lastPaymentOn: (r.last_payment_on as string | null) ?? "",
    closed: { on: r.closed_on as number, by: by(c, r, "closed_by") },
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    note: r.note as string,
    privateNote: r.private_note as string,
    totals: money(r),
    items: all<Record<string, unknown>>(c, `SELECT ${ITEM_COLS} FROM invoice_items WHERE invoice_id = ? ORDER BY position`, id).map(item),
    raw: rawOf(r.raw),
  };
}

export function estimates(c: Ctx) {
  return all<Record<string, unknown>>(c, `SELECT id, name, company_name, status, created_on, sent_on, total FROM estimates ORDER BY created_on DESC, id DESC`).map((r) => ({
    id: r.id as number,
    name: r.name as string,
    companyName: r.company_name as string,
    status: r.status as string,
    createdOn: r.created_on as number,
    sentOn: r.sent_on as number,
    total: r.total as string,
  }));
}

export function estimateDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM estimates WHERE id = ?`, id);
  if (!r) return null;
  return {
    id,
    name: r.name as string,
    status: r.status as string,
    companyName: r.company_name as string,
    companyAddress: r.company_address as string,
    recipients: r.recipients as string,
    emailFrom: [r.email_from_name, r.email_from_email].filter(Boolean).join(" · "),
    sent: { on: r.sent_on as number, by: by(c, r, "sent_by") },
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    updated: { on: r.updated_on as number, by: by(c, r, "updated_by") },
    note: r.note as string,
    privateNote: (r.private_note as string | null) ?? "",
    totals: money(r),
    items: all<Record<string, unknown>>(c, `SELECT ${ITEM_COLS} FROM estimate_items WHERE estimate_id = ? ORDER BY position`, id).map(item),
    raw: rawOf(r.raw),
  };
}

function money(r: Record<string, unknown>) {
  return {
    discountRate: r.discount_rate as string,
    subtotal: r.subtotal as string,
    discount: r.discount as string,
    tax: r.tax as string,
    total: r.total as string,
    paidAmount: r.paid_amount as string,
    balanceDue: r.balance_due as string,
  };
}

function item(r: Record<string, unknown>) {
  return {
    id: r.id as number,
    position: r.position as number,
    description: r.description as string,
    quantity: r.quantity as string,
    unitCost: r.unit_cost as string,
    discountRate: r.discount_rate as string,
    subtotal: r.subtotal as string,
    discount: r.discount as string,
    firstTax: r.first_tax as string,
    secondTax: r.second_tax as string,
    total: r.total as string,
  };
}

// ─── People and companies ─────────────────────────────────────────────────────

export function people(c: Ctx) {
  return all<Record<string, unknown>>(
    c,
    `SELECT p.key, p.user_id, p.name, p.email, p.is_former, p.company_id, p.ref_count, u.type, u.title, u.is_archived, co.name AS company_name
     FROM people p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN companies co ON co.id = p.company_id
     ORDER BY p.is_former, p.name COLLATE NOCASE`,
  ).map((r) => ({
    key: r.key as string,
    userId: (r.user_id as number | null) ?? null,
    name: r.name as string,
    email: r.email as string,
    former: bool(r.is_former),
    type: (r.type as string | null) ?? null,
    title: (r.title as string | null) ?? "",
    archived: bool(r.is_archived),
    company: r.company_id ? { id: r.company_id as number, name: (r.company_name as string | null) ?? "" } : null,
    refCount: r.ref_count as number,
  }));
}

export function personDetail(c: Ctx, key: string) {
  const p = one<Record<string, unknown>>(c, `SELECT * FROM people WHERE key = ?`, key);
  if (!p) return null;
  const uid = (p.user_id as number | null) ?? null;
  const email = ((p.email as string) ?? "").toLowerCase();
  const user = uid ? one<Record<string, unknown>>(c, `SELECT * FROM users WHERE id = ?`, uid) : null;
  const company = p.company_id ? one<{ id: number; name: string }>(c, `SELECT id, name FROM companies WHERE id = ?`, p.company_id as number) : null;
  // Records created by this person: by user id, or (former users) id 0 plus the denormalized email.
  const who = uid ? `created_by_id = ${Number(uid)}` : `created_by_id = 0 AND lower(created_by_email) = ?`;
  const wp: Bind[] = uid ? [] : [email];
  const activity = all<{ type: string; id: number; name: string | null; on: number; project_id: number; parent_type: string | null; parent_id: number | null }>(
    c,
    `SELECT * FROM (
       SELECT 'task' AS type, id, name, created_on AS "on", project_id, NULL AS parent_type, NULL AS parent_id FROM tasks WHERE ${who}
       UNION ALL SELECT 'discussion', id, name, created_on, project_id, NULL, NULL FROM discussions WHERE ${who}
       UNION ALL SELECT 'note', id, name, created_on, project_id, NULL, NULL FROM notes WHERE ${who}
       UNION ALL SELECT 'comment', id, NULL, created_on, project_id, parent_type, parent_id FROM comments WHERE ${who}
     ) ORDER BY "on" DESC LIMIT 50`,
    ...wp,
    ...wp,
    ...wp,
    ...wp,
  ).map((a) => ({
    type: a.type,
    id: a.id,
    on: a.on,
    projectId: a.project_id,
    target: a.type === "comment" ? parentLink(c, "Comment", a.id) : { type: a.type as ParentLink["type"], id: a.id, name: a.name ?? "" },
  }));
  const userWhere = uid ? `user_id = ${Number(uid)}` : `user_id = 0 AND lower(user_email) = ?`;
  const hours = one<{ h: number; n: number }>(c, `SELECT COALESCE(SUM(value), 0) AS h, COUNT(*) AS n FROM time_records WHERE ${userWhere}`, ...wp);
  const projectIds = uid
    ? all<{ id: number }>(c, `SELECT project_id AS id FROM project_members WHERE user_id = ? UNION SELECT id FROM projects WHERE leader_id = ?`, uid, uid).map((r) => r.id)
    : [...new Set(activity.map((a) => a.projectId))];
  return {
    key,
    userId: uid,
    name: p.name as string,
    email: p.email as string,
    former: bool(p.is_former),
    refCount: p.ref_count as number,
    company,
    user: user
      ? {
          type: user.type as string,
          title: user.title as string,
          phone: user.phone as string,
          imType: user.im_type as string,
          imHandle: user.im_handle as string,
          archived: bool(user.is_archived),
          created: { on: user.created_on as number, by: by(c, user, "created_by") },
        }
      : null,
    projects: all<{ id: number; name: string; is_completed: number }>(c, `SELECT id, name, is_completed FROM projects WHERE id IN (${inList(projectIds)}) ORDER BY is_completed, name COLLATE NOCASE`, ...projectIds).map(
      (r) => ({ id: r.id, name: r.name, completed: bool(r.is_completed) }),
    ),
    openTasks: uid
      ? all<{ id: number; name: string; project_id: number; due_on: number }>(
          c,
          `SELECT t.id, t.name, t.project_id, t.due_on FROM task_assignees a JOIN tasks t ON t.id = a.task_id WHERE a.user_id = ? AND t.is_completed = 0 ORDER BY t.due_on = 0, t.due_on, t.id LIMIT 100`,
          uid,
        ).map((t) => ({ id: t.id, name: t.name, projectId: t.project_id, dueOn: t.due_on }))
      : [],
    time: { hours: hours?.h ?? 0, records: hours?.n ?? 0 },
    activity,
    raw: user ? rawOf(user.raw) : {},
  };
}

export function companies(c: Ctx) {
  return all<Record<string, unknown>>(
    c,
    `SELECT co.id, co.name, co.is_archived,
       (SELECT COUNT(*) FROM users u WHERE u.company_id = co.id) AS users,
       (SELECT COUNT(*) FROM projects p WHERE p.company_id = co.id) AS projects
     FROM companies co ORDER BY co.is_archived, co.name COLLATE NOCASE`,
  ).map((r) => ({ id: r.id as number, name: r.name as string, archived: bool(r.is_archived), users: r.users as number, projects: r.projects as number }));
}

export function companyDetail(c: Ctx, id: number) {
  const r = one<Record<string, unknown>>(c, `SELECT * FROM companies WHERE id = ?`, id);
  if (!r) return null;
  const name = r.name as string;
  return {
    id,
    name,
    address: (r.address as string | null) ?? "",
    homepageUrl: (r.homepage_url as string | null) ?? "",
    phone: (r.phone as string | null) ?? "",
    archived: bool(r.is_archived),
    created: { on: r.created_on as number, by: by(c, r, "created_by") },
    users: all<{ id: number; first_name: string; last_name: string; title: string; is_archived: number }>(
      c,
      `SELECT id, first_name, last_name, title, is_archived FROM users WHERE company_id = ? ORDER BY first_name COLLATE NOCASE`,
      id,
    ).map((u) => ({ key: `user:${u.id}`, name: `${u.first_name} ${u.last_name}`.trim(), title: u.title, archived: bool(u.is_archived) })),
    projects: all<{ id: number; name: string; is_completed: number }>(c, `SELECT id, name, is_completed FROM projects WHERE company_id = ? ORDER BY is_completed, name COLLATE NOCASE`, id).map(
      (p) => ({ id: p.id, name: p.name, completed: bool(p.is_completed) }),
    ),
    /** Invoices and estimates only store the company name, so they are matched by name. */
    invoices: all<{ id: number; number: string; issued_on: string; total: string }>(c, `SELECT id, number, issued_on, total FROM invoices WHERE company_name = ? ORDER BY issued_on DESC`, name),
    estimates: all<{ id: number; name: string; status: string; total: string }>(c, `SELECT id, name, status, total FROM estimates WHERE company_name = ? ORDER BY created_on DESC`, name),
    raw: rawOf(r.raw),
  };
}
