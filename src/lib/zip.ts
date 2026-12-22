/** Project zips: names, member validation and in-memory access. Nothing is ever extracted. */
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { readZipEntries, readZipEntry, ZipError, type ZipEntry, type ZipErrorCode } from "./zip-reader";

/** The JSON files each project zip contains. */
export const PROJECT_JSON_FILES = [
  "assignees.json",
  "attachments.json",
  "comments.json",
  "discussions.json",
  "expenses.json",
  "files.json",
  "folders.json",
  "notebooks.json",
  "notes.json",
  "project.json",
  "reactions.json",
  "signature.json",
  "subtasks.json",
  "task_lists.json",
  "tasks.json",
  "time_records.json",
] as const;

const ZIP_NAME = /-(\d+)\.zip$/i;
const INNER_FOLDER = /^(\d+)-project-(\d+)-for-member-(\d+)$/;

/** Project id = trailing number of the zip file name (`<slug>-<projectId>.zip`). */
export function parseZipName(fileName: string): number | null {
  const m = ZIP_NAME.exec(basename(fileName));
  return m ? Number(m[1]) : null;
}

export interface InnerFolder {
  userId: number;
  projectId: number;
  memberId: number;
}

/** Parse `<userId>-project-<projectId>-for-member-<memberId>` (trailing slash allowed). */
export function parseInnerFolder(name: string): InnerFolder | null {
  const m = INNER_FOLDER.exec(name.replace(/\/+$/, ""));
  if (!m) return null;
  return { userId: Number(m[1]), projectId: Number(m[2]), memberId: Number(m[3]) };
}

/** True for member paths that could escape the target directory. */
export function isUnsafeMemberPath(member: string): boolean {
  if (member.startsWith("/") || member.startsWith("\\") || /^[A-Za-z]:/.test(member)) return true;
  if (member.includes("\0")) return true;
  return member.split(/[\\/]/).some((part) => part === "..");
}

export type ZipProblem =
  | "unsafe-path"
  | "no-inner-folder"
  | "multiple-top-level-entries"
  | "bad-inner-folder-name"
  | "project-id-mismatch"
  | "unexpected-member"
  | "missing-member";

/** Validate a zip's member list. Returns problem codes only, never names. */
export function validateMembers(members: string[], expectedProjectId: number): { problems: ZipProblem[]; inner: InnerFolder | null } {
  const problems = new Set<ZipProblem>();
  if (members.some(isUnsafeMemberPath)) problems.add("unsafe-path");
  const tops = new Set(members.map((m) => m.split("/")[0] ?? ""));
  if (tops.size !== 1) problems.add(tops.size === 0 ? "no-inner-folder" : "multiple-top-level-entries");
  const top = [...tops][0] ?? "";
  const inner = parseInnerFolder(top);
  if (!inner) problems.add("bad-inner-folder-name");
  else if (inner.projectId !== expectedProjectId) problems.add("project-id-mismatch");
  const files = members.filter((m) => !m.endsWith("/")).map((m) => m.slice(top.length + 1));
  const expected = new Set<string>(PROJECT_JSON_FILES);
  for (const f of files) if (!expected.has(f)) problems.add("unexpected-member");
  for (const f of expected) if (!files.includes(f)) problems.add("missing-member");
  return { problems: [...problems], inner };
}

export interface ProjectZip {
  projectId: number;
  zipPath: string;
}

/** Enumerate project zips. Zips whose name has no trailing id are counted, not listed. */
export function listProjectZips(exportDir: string): { zips: ProjectZip[]; unparseable: number; duplicateIds: number[] } {
  const dir = join(exportDir, "projects");
  const zips: ProjectZip[] = [];
  let unparseable = 0;
  for (const name of readdirSync(dir).sort()) {
    if (!name.toLowerCase().endsWith(".zip")) continue;
    const projectId = parseZipName(name);
    if (projectId === null) {
      unparseable++;
      continue;
    }
    zips.push({ projectId, zipPath: join(dir, name) });
  }
  const seen = new Map<number, number>();
  for (const z of zips) seen.set(z.projectId, (seen.get(z.projectId) ?? 0) + 1);
  const duplicateIds = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  return { zips, unparseable, duplicateIds };
}

/** Why a project zip can't be used at all. Value-free. */
export type ZipFailure = ZipErrorCode | "unsafe-path" | "duplicate-member" | "no-inner-folder";

export interface OpenedProjectZip {
  /** Set when the zip can't be used; then `members` is empty. */
  failure: ZipFailure | null;
  problems: ZipProblem[];
  inner: InnerFolder | null;
  /** Project JSON files present in the inner folder, by file name. */
  members: Map<string, ZipEntry>;
}

/**
 * Read a project zip's central directory (no extraction) and locate its 16 JSON members.
 * Unsafe or duplicate member names and a missing `<u>-project-<p>-for-member-<m>/` folder make it unusable;
 * other problems (missing or unexpected members, id mismatch) are only reported.
 */
export function openProjectZip(z: ProjectZip): OpenedProjectZip {
  const fail = (failure: ZipFailure, problems: ZipProblem[] = []): OpenedProjectZip => ({ failure, problems, inner: null, members: new Map() });
  let entries: ZipEntry[];
  try {
    entries = readZipEntries(z.zipPath);
  } catch (e) {
    if (e instanceof ZipError) return fail(e.code);
    throw e;
  }
  const names = entries.map((e) => e.name);
  const { problems } = validateMembers(names, z.projectId);
  if (problems.includes("unsafe-path")) return fail("unsafe-path", problems);
  if (new Set(names).size !== names.length) return fail("duplicate-member", problems);
  const tops = [...new Set(names.map((n) => n.split("/")[0] ?? ""))].map((n) => ({ n, inner: parseInnerFolder(n) })).filter((c) => c.inner !== null);
  if (tops.length !== 1) return fail("no-inner-folder", problems);
  const top = tops[0]!;
  const files = new Set<string>(PROJECT_JSON_FILES);
  const members = new Map<string, ZipEntry>();
  for (const e of entries) {
    const rest = e.name.startsWith(`${top.n}/`) ? e.name.slice(top.n.length + 1) : null;
    if (rest !== null && files.has(rest)) members.set(rest, e);
  }
  return { failure: null, problems, inner: top.inner, members };
}

export interface ZipCheckSummary {
  zips: number;
  ok: number;
  failed: number;
  unparseable: number;
  /** Project id + problem codes, value-free. */
  messages: string[];
  /** Project ids of usable zips that lack some of the 16 JSON files. */
  incomplete: number[];
}

/**
 * Check every project zip without extracting anything. With `readData`, also decompresses each JSON member
 * and verifies its size and CRC-32.
 */
export function checkProjectZips(exportDir: string, opts: { readData?: boolean } = {}): ZipCheckSummary {
  const { zips, unparseable, duplicateIds } = listProjectZips(exportDir);
  const s: ZipCheckSummary = { zips: zips.length, ok: 0, failed: 0, unparseable, messages: [], incomplete: [] };
  for (const z of zips) {
    if (duplicateIds.includes(z.projectId)) {
      s.failed++;
      s.messages.push(`project#${z.projectId}: failed (duplicate project id in zip names)`);
      continue;
    }
    const o = openProjectZip(z);
    let failure: string | null = o.failure;
    if (!failure && opts.readData) {
      for (const [f, e] of o.members) {
        try {
          readZipEntry(z.zipPath, e);
        } catch (err) {
          if (!(err instanceof ZipError)) throw err;
          failure = `${f}: ${err.code}`;
          break;
        }
      }
    }
    if (failure) s.failed++;
    else s.ok++;
    if (failure || o.problems.length) s.messages.push(`project#${z.projectId}: ${failure ? `failed (${failure})` : "ok"}${o.problems.length ? ` [${o.problems.join(", ")}]` : ""}`);
    if (!o.failure && o.members.size < PROJECT_JSON_FILES.length) s.incomplete.push(z.projectId);
  }
  return s;
}

export function formatZipCheck(s: ZipCheckSummary): string {
  const lines = [...s.messages.map((m) => `  ${m}`), `zips: ${s.zips} project zip(s): ${s.ok} ok, ${s.failed} failed.`];
  if (s.unparseable) lines.push(`zips: ${s.unparseable} zip(s) without a trailing project id were ignored.`);
  if (s.incomplete.length) lines.push(`zips: missing JSON files (project ids): ${s.incomplete.join(", ")}`);
  return lines.join("\n");
}
