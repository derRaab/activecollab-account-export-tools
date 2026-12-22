/**
 * Relationship map: ID references, polymorphic links and attachment → file mapping.
 * Outputs match rates and counts only.
 */
import { existsSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { buildDirFor, resolveExportDir } from "../src/lib/export-dir";
import { loadExport, type Row } from "../src/lib/load";
import { mdTable, pct, writeReport } from "../src/lib/report";

/** parent_type value → entity. */
export const PARENT_TYPES: Record<string, string> = { Task: "tasks", Comment: "comments", Discussion: "discussions", Note: "notes", Project: "project", File: "files" };

/** Field name → target entity (or null: target not in export). Applies to every entity unless overridden. */
export const FIELD_TARGETS: Record<string, string | null> = {
  project_id: "project",
  task_list_id: "task_lists",
  task_id: "tasks",
  notebook_id: "notebooks",
  folder_id: "folders",
  company_id: "companies",
  label_ids: "task_labels",
  created_by_id: "users",
  updated_by_id: "users",
  completed_by_id: "users",
  closed_by_id: "users",
  sent_by_id: "users",
  archived_by_id: "users",
  delegated_by_id: "users",
  user_id: "users",
  assignee_id: "users",
  assignee_ids: "users",
  leader_id: "users",
  member_ids: "users",
  contributors: "users",
  job_type_id: null,
  currency_id: null,
};
export const ENTITY_OVERRIDES: Record<string, Record<string, string | null>> = {
  project: {
    category_id: "project_categories",
    label_id: "project_labels",
    folder_ids: "folders",
    notebook_ids: "notebooks",
    task_list_ids: "task_lists",
    task_ids: "tasks",
    subtask_ids: "subtasks",
    assignee_ids: "assignees",
    discussion_ids: "discussions",
    file_ids: "files",
    note_ids: "notes",
    time_record_ids: "time_records",
    expense_ids: "expenses",
    comment_ids: "comments",
    reaction_ids: "reactions",
    attachment_ids: "attachments",
  },
  expenses: { category_id: null },
  folders: { parent_id: "folders" },
};

export interface RefStat {
  entity: string;
  field: string;
  target: string;
  refs: number;
  zero: number;
  nulls: number;
  matched: number;
  unmatched: number;
  /** Unmatched user refs whose denormalized *_email matches a known user email. */
  unmatchedEmailKnown?: number;
  /** Unmatched user refs that still carry a denormalized name/email. */
  unmatchedWithIdentity?: number;
  /** Zero user refs that still carry a denormalized name/email, and how many of those emails are known users. */
  zeroWithIdentity?: number;
  zeroEmailKnown?: number;
  /** Matched refs whose target lives in a different project zip. */
  crossProject?: number;
}

export function targetOf(entity: string, field: string): string | null | undefined {
  const o = ENTITY_OVERRIDES[entity];
  if (o && field in o) return o[field];
  return FIELD_TARGETS[field];
}

function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const { rows, values, inner } = loadExport(exportDir);

  // ID index per entity
  const ids = new Map<string, Map<number, Row[]>>();
  const dupes: Record<string, { duplicateIds: number; acrossZips: number }> = {};
  for (const [e, list] of rows) {
    const m = new Map<number, Row[]>();
    for (const r of list) {
      const id = r.rec.id;
      if (typeof id === "number") m.set(id, [...(m.get(id) ?? []), r]);
    }
    ids.set(e, m);
    const d = [...m.values()].filter((l) => l.length > 1);
    if (d.length) dupes[e] = { duplicateIds: d.length, acrossZips: d.filter((l) => new Set(l.map((r) => r.zipProjectId)).size > 1).length };
  }
  const userEmails = new Set((rows.get("users") ?? []).map((r) => String(r.rec.email ?? "").toLowerCase()));

  // Plain id references
  const stats = new Map<string, RefStat>();
  const unknownFields = new Map<string, number>();
  const stat = (entity: string, field: string, target: string) => {
    const k = `${entity}.${field}`;
    let s = stats.get(k);
    if (!s) stats.set(k, (s = { entity, field, target, refs: 0, zero: 0, nulls: 0, matched: 0, unmatched: 0 }));
    return s;
  };
  const check = (s: RefStat, v: unknown, row: Row, prefix?: string) => {
    s.refs++;
    if (v === null) return void s.nulls++;
    if (v === 0) {
      s.zero++;
      if (s.target === "users" && prefix) {
        const email = row.rec[`${prefix}_email`];
        const name = row.rec[`${prefix}_name`];
        if ((typeof email === "string" && email) || (typeof name === "string" && name)) s.zeroWithIdentity = (s.zeroWithIdentity ?? 0) + 1;
        if (typeof email === "string" && email && userEmails.has(email.toLowerCase())) s.zeroEmailKnown = (s.zeroEmailKnown ?? 0) + 1;
      }
      return;
    }
    const hit = typeof v === "number" ? ids.get(s.target)?.get(v) : undefined;
    if (hit) {
      s.matched++;
      if (row.zipProjectId !== undefined && hit.every((h) => h.zipProjectId !== undefined && h.zipProjectId !== row.zipProjectId)) s.crossProject = (s.crossProject ?? 0) + 1;
      return;
    }
    s.unmatched++;
    if (s.target === "users" && prefix) {
      const email = row.rec[`${prefix}_email`];
      const name = row.rec[`${prefix}_name`];
      if (typeof email === "string" && email && userEmails.has(email.toLowerCase())) s.unmatchedEmailKnown = (s.unmatchedEmailKnown ?? 0) + 1;
      if ((typeof email === "string" && email) || (typeof name === "string" && name)) s.unmatchedWithIdentity = (s.unmatchedWithIdentity ?? 0) + 1;
    }
  };
  for (const [e, list] of rows) {
    for (const row of list) {
      for (const [field, v] of Object.entries(row.rec)) {
        if (field === "id" || field === "parent_id") continue;
        const isRefName = /_id$|_ids$/.test(field) || field === "contributors";
        const target = targetOf(e, field);
        if (target === undefined) {
          if (isRefName) unknownFields.set(`${e}.${field}`, (unknownFields.get(`${e}.${field}`) ?? 0) + 1);
          continue;
        }
        if (target === null) {
          stat(e, field, "(not in export)").refs++;
          continue;
        }
        const prefix = field.endsWith("_by_id") ? field.slice(0, -3) : field === "user_id" ? "user" : undefined;
        if (Array.isArray(v)) for (const x of v) check(stat(e, `${field}[]`, target), x, row);
        else check(stat(e, field, target), v, row, prefix);
      }
      if (e === "folders" && "parent_id" in row.rec) check(stat(e, "parent_id", "folders"), row.rec.parent_id, row);
    }
  }

  // Polymorphic parent_type / parent_id
  const poly: { entity: string; parentType: string; target: string; refs: number; matched: number; zero: number; crossProject: number }[] = [];
  for (const [e, list] of rows) {
    if (e === "folders") continue;
    const by = new Map<string, Row[]>();
    for (const r of list) if (typeof r.rec.parent_type === "string") by.set(r.rec.parent_type, [...(by.get(r.rec.parent_type) ?? []), r]);
    for (const [pt, rs] of by) {
      const target = PARENT_TYPES[pt] ?? "(unknown)";
      let matched = 0, zero = 0, cross = 0;
      for (const r of rs) {
        if (r.rec.parent_id === 0) { zero++; continue; }
        const hit = ids.get(target)?.get(r.rec.parent_id as number);
        if (hit) {
          matched++;
          if (r.zipProjectId !== undefined && hit.every((h) => h.zipProjectId !== r.zipProjectId)) cross++;
        }
      }
      poly.push({ entity: e, parentType: pt, target, refs: rs.length, matched, zero, crossProject: cross });
    }
  }

  // project_id vs the zip it came from
  const zipConsistency: Record<string, { checked: number; mismatched: number }> = {};
  for (const [e, list] of rows) {
    for (const r of list) {
      if (r.zipProjectId === undefined) continue;
      const pid = e === "project" ? r.rec.id : r.rec.project_id;
      if (typeof pid !== "number") continue;
      const z = (zipConsistency[e] ??= { checked: 0, mismatched: 0 });
      z.checked++;
      if (pid !== r.zipProjectId) z.mismatched++;
    }
  }

  // Folder-name ids vs users
  const userIds = ids.get("users") ?? new Map();
  const innerIds = {
    zipFolders: inner.length,
    distinctUserIds: new Set(inner.map((i) => i.userId)).size,
    userIdsKnown: new Set(inner.filter((i) => userIds.has(i.userId)).map((i) => i.userId)).size,
    distinctMemberIds: new Set(inner.map((i) => i.memberId)).size,
    memberIdsKnown: new Set(inner.filter((i) => userIds.has(i.memberId)).map((i) => i.memberId)).size,
    memberIsProjectMember: inner.filter((i) => {
      const p = rows.get("project")?.find((r) => r.zipProjectId === i.projectId);
      return Array.isArray(p?.rec.member_ids) && (p.rec.member_ids as unknown[]).includes(i.memberId);
    }).length,
    memberIsProjectLeader: inner.filter((i) => rows.get("project")?.find((r) => r.zipProjectId === i.projectId)?.rec.leader_id === i.memberId).length,
    memberIsProjectCreator: inner.filter((i) => rows.get("project")?.find((r) => r.zipProjectId === i.projectId)?.rec.created_by_id === i.memberId).length,
  };

  // Attachments / files → upload folder
  const uploadDir = join(exportDir, "upload");
  const onDisk = new Set<string>();
  for (const d of readdirSync(uploadDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of readdirSync(join(uploadDir, d.name))) onDisk.add(`${d.name}/${f}`);
  }
  const onDiskBase = new Set([...onDisk].map((p) => basename(p)));
  const index = new Set((values.get("files_index") ?? []).filter((v): v is string => typeof v === "string"));
  const indexBase = new Map([...index].map((p) => [basename(p), p]));
  const resolveOnDisk = (v: string): string | null => {
    for (const cand of [v, v.replace(/^\/+/, ""), v.replace(/^upload\//, "")]) {
      if (onDisk.has(cand)) return cand;
      if (existsSync(join(exportDir, cand)) && cand.startsWith("upload/")) return relative(uploadDir, join(exportDir, cand));
    }
    return null;
  };
  const indexOnDisk = [...index].filter((p) => resolveOnDisk(p) !== null).length;
  const indexBaseOnDisk = [...index].filter((p) => onDiskBase.has(basename(p))).length;

  const fieldMatch: { entity: string; field: string; values: number; inIndex: number; indexBasename: number; onDiskPath: number; onDiskBasename: number }[] = [];
  const referenced = new Set<string>();
  for (const e of ["attachments", "files"]) {
    const list = rows.get(e) ?? [];
    const fields = new Set(list.flatMap((r) => Object.keys(r.rec)));
    for (const f of fields) {
      let n = 0, inIdx = 0, idxBase = 0, disk = 0, diskBase = 0;
      for (const r of list) {
        const v = r.rec[f];
        if (typeof v !== "string" || !v) continue;
        n++;
        if (index.has(v)) inIdx++;
        if (indexBase.has(basename(v))) idxBase++;
        const resolved = resolveOnDisk(v);
        if (resolved) { disk++; if (f === "location") referenced.add(resolved); }
        if (onDiskBase.has(basename(v))) diskBase++;
      }
      if (inIdx || idxBase || disk || diskBase) fieldMatch.push({ entity: e, field: f, values: n, inIndex: inIdx, indexBasename: idxBase, onDiskPath: disk, onDiskBasename: diskBase });
    }
  }
  const unreferencedOnDisk = [...onDisk].filter((p) => !referenced.has(p)).length;
  const indexNotReferenced = [...index].filter((p) => { const r = resolveOnDisk(p); return r === null || !referenced.has(r); }).length;
  // Same physical file used by several records?
  const locCount = new Map<string, number>();
  for (const e of ["attachments", "files"]) for (const r of rows.get(e) ?? []) if (typeof r.rec.location === "string") locCount.set(r.rec.location, (locCount.get(r.rec.location) ?? 0) + 1);
  const sharedLocations = [...locCount.values()].filter((n) => n > 1).length;

  const refRows = [...stats.values()].sort((a, b) => `${a.entity}.${a.field}`.localeCompare(`${b.entity}.${b.field}`));
  const data = { duplicateIds: dupes, references: refRows, polymorphic: poly, zipConsistency, innerFolderIds: innerIds, unknownIdFields: Object.fromEntries(unknownFields), files: { onDisk: onDisk.size, indexEntries: index.size, indexOnDisk, indexBasenameOnDisk: indexBaseOnDisk, fieldMatch, referencedOnDisk: referenced.size, unreferencedOnDisk, indexNotReferenced, sharedLocations } };

  const md = [
    "# Relationships\n",
    "## ID references\n",
    "zero = value 0 (treated as 'none'). Rates are of non-zero, non-null refs.\n",
    mdTable(
      ["field", "target", "refs", "zero", "zero: has name/email / email is a known user", "null", "matched", "unmatched", "unmatched: email known / has name+email", "cross-project"],
      refRows.map((s) => [`${s.entity}.${s.field}`, s.target, s.refs, s.zero, s.zeroWithIdentity !== undefined ? `${s.zeroWithIdentity} / ${s.zeroEmailKnown ?? 0}` : "", s.nulls, s.target === "(not in export)" ? "-" : `${s.matched} (${pct(s.matched, s.matched + s.unmatched)})`, s.unmatched, s.target === "users" && s.unmatched ? `${s.unmatchedEmailKnown ?? 0} / ${s.unmatchedWithIdentity ?? 0}` : "", s.crossProject ?? ""]),
    ),
    "\n## Polymorphic parent_type / parent_id\n",
    mdTable(["entity", "parent_type", "target", "refs", "zero", "matched", "cross-project"], poly.map((p) => [p.entity, p.parentType, p.target, p.refs, p.zero, `${p.matched} (${pct(p.matched, p.refs - p.zero)})`, p.crossProject])),
    "\n## Duplicate ids within an entity\n",
    Object.keys(dupes).length ? mdTable(["entity", "duplicate ids", "across zips"], Object.entries(dupes).map(([e, d]) => [e, d.duplicateIds, d.acrossZips])) : "none\n",
    "\n## Record project_id vs. zip project id\n",
    mdTable(["entity", "checked", "mismatched"], Object.entries(zipConsistency).map(([e, z]) => [e, z.checked, z.mismatched])),
    "\n## Ids in zip folder names (`<userId>-project-<projectId>-for-member-<memberId>`)\n",
    "```json\n" + JSON.stringify(innerIds, null, 2) + "\n```\n",
    "\n## Unmapped *_id fields\n",
    Object.keys(unknownFields).length ? Object.entries(unknownFields).map(([k, n]) => `- ${k}: ${n}`).join("\n") + "\n" : "none\n",
    "\n## Files\n",
    `On disk (upload/YYYY-MM/*): ${onDisk.size}. files_index entries: ${index.size}, resolvable on disk: ${indexOnDisk}, basename on disk: ${indexBaseOnDisk}.\n`,
    mdTable(["entity.field", "values", "= files_index entry", "basename in index", "resolves on disk", "basename on disk"], fieldMatch.map((f) => [`${f.entity}.${f.field}`, f.values, f.inIndex, f.indexBasename, f.onDiskPath, f.onDiskBasename])),
    `\nOn-disk files referenced by a record's location: ${referenced.size}; not referenced: ${unreferencedOnDisk}. files_index entries not referenced: ${indexNotReferenced}. Locations shared by more than one record: ${sharedLocations}.\n`,
  ].join("\n");
  writeReport(buildDir, "relations", data, md);
  console.log(md);
}

if (import.meta.main) main();
