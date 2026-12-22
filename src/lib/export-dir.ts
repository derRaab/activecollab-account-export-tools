import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** True inside a `bun build --compile` executable, whose modules live in Bun's virtual file system. */
export const IS_COMPILED = /^(\/\$bunfs\/|[A-Za-z]:\\~BUN\\)/.test(import.meta.dir + "/");

/**
 * Root for `data/` (and, in the repository, everything else).
 * From source: the repository root (this file lives in src/lib).
 * In the single executable: the folder that holds the executable, so `data/build` and `data/export` sit next to it.
 */
export const REPO_ROOT = IS_COMPILED ? dirname(process.execPath) : resolve(import.meta.dir, "../..");
export const DEFAULT_EXPORT_DIR = join(REPO_ROOT, "data/export");

/** Top-level JSON files seen in the export this tool was built for. */
export const EXPECTED_TOP_LEVEL_JSON = [
  "companies.json",
  "estimates.json",
  "invoices.json",
  "project_categories.json",
  "project_labels.json",
  "task_labels.json",
  "teams.json",
  "users.json",
] as const;

/** Resolve the export directory from `--export <dir>`, then AC_EXPORT_DIR, then the default. */
export function resolveExportDir(argv: string[] = process.argv.slice(2), env = process.env): string {
  const i = argv.indexOf("--export");
  if (i >= 0) {
    const value = argv[i + 1];
    if (!value) throw new Error("--export requires a directory argument");
    return resolve(value);
  }
  if (env.AC_EXPORT_DIR) return resolve(env.AC_EXPORT_DIR);
  return DEFAULT_EXPORT_DIR;
}

/** Short, stable, value-free key for an export directory (hash of its absolute path). */
export function exportKey(exportDir: string): string {
  return createHash("sha256").update(resolve(exportDir)).digest("hex").slice(0, 12);
}

/** Where generated data for an export goes. */
export function buildDirFor(exportDir: string, root = REPO_ROOT): string {
  return join(root, "data/build", exportKey(exportDir));
}

export interface ExportDirCheck {
  ok: boolean;
  /** Missing parts, by their expected (generic) names. */
  missing: string[];
}

/** Check whether a directory looks like an ActiveCollab account export. */
export function validateExportDir(dir: string): ExportDirCheck {
  const missing: string[] = [];
  const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
  const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
  if (!isDir(dir)) return { ok: false, missing: ["<export directory>"] };
  if (!isDir(join(dir, "projects"))) missing.push("projects/");
  if (!isDir(join(dir, "upload"))) missing.push("upload/");
  if (!isFile(join(dir, "upload/files_index.json"))) missing.push("upload/files_index.json");
  for (const f of EXPECTED_TOP_LEVEL_JSON) if (!isFile(join(dir, f))) missing.push(f);
  return { ok: missing.length === 0, missing };
}
