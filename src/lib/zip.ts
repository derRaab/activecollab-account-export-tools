import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";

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

/** List member names of a zip using the system `unzip` (no extraction). */
export function listZipMembers(zipPath: string): string[] {
  const r = Bun.spawnSync(["unzip", "-Z1", zipPath], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`unzip -Z1 failed (exit ${r.exitCode})`);
  return r.stdout.toString().split("\n").filter(Boolean);
}

export interface ProjectZip {
  projectId: number;
  zipPath: string;
  /** Sibling folder the zip is extracted into: `projects/<name>/`. */
  folderPath: string;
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
    zips.push({ projectId, zipPath: join(dir, name), folderPath: join(dir, name.replace(/\.zip$/i, "")) });
  }
  const seen = new Map<number, number>();
  for (const z of zips) seen.set(z.projectId, (seen.get(z.projectId) ?? 0) + 1);
  const duplicateIds = [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  return { zips, unparseable, duplicateIds };
}

export type UnzipOutcome = "unzipped" | "skipped" | "failed";

/**
 * Extract a zip into its sibling folder. Never overwrites: if the folder exists, skip.
 * Extracts into a temporary sibling (`.<name>.partial`, owned by this tool) and renames it into place.
 */
export function unzipProject(z: ProjectZip): { outcome: UnzipOutcome; problems: ZipProblem[] | string[] } {
  if (existsSync(z.folderPath)) return { outcome: "skipped", problems: [] };
  const members = listZipMembers(z.zipPath);
  const { problems } = validateMembers(members, z.projectId);
  if (problems.includes("unsafe-path")) return { outcome: "failed", problems };
  const partial = join(z.folderPath, "..", `.${basename(z.folderPath)}.partial`);
  if (existsSync(partial)) rmSync(partial, { recursive: true, force: true }); // leftover from an interrupted run of this tool
  mkdirSync(partial);
  const r = Bun.spawnSync(["unzip", "-q", "-n", z.zipPath, "-d", partial], { stdout: "ignore", stderr: "ignore" });
  if (r.exitCode !== 0) {
    rmSync(partial, { recursive: true, force: true });
    return { outcome: "failed", problems: [`unzip-exit-${r.exitCode}`] };
  }
  if (existsSync(z.folderPath)) {
    rmSync(partial, { recursive: true, force: true });
    return { outcome: "skipped", problems: [] };
  }
  renameSync(partial, z.folderPath);
  return { outcome: "unzipped", problems };
}

/** Find the inner `<userId>-project-<projectId>-for-member-<memberId>` folder of an extracted project. */
export function findInnerFolder(folderPath: string): { path: string; inner: InnerFolder } | null {
  if (!existsSync(folderPath) || !statSync(folderPath).isDirectory()) return null;
  const candidates = readdirSync(folderPath)
    .map((n) => ({ n, inner: parseInnerFolder(n) }))
    .filter((c): c is { n: string; inner: InnerFolder } => c.inner !== null);
  if (candidates.length !== 1) return null;
  const c = candidates[0]!;
  return { path: join(folderPath, c.n), inner: c.inner };
}
