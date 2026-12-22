import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** True inside a `bun build --compile` executable, whose modules live in Bun's virtual file system. */
export const IS_COMPILED = /^(\/\$bunfs\/|[A-Za-z]:\\~BUN\\)/.test(import.meta.dir + "/");

/**
 * Root for `data/` (and, in the repository, everything else).
 * From source: the repository root (this file lives in src/lib).
 * In the single executable: the folder that holds the executable, so `data/build` and `data/export` sit next to it.
 */
export const REPO_ROOT = IS_COMPILED ? dirname(process.execPath) : resolve(import.meta.dir, "../..");
export const DATA_DIR = join(REPO_ROOT, "data");
export const DEFAULT_EXPORT_DIR = join(DATA_DIR, "export");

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

/** Several exports were found, so none can be picked automatically. Value-free message. */
export class ExportDirError extends Error {}

/** True if `--export` or AC_EXPORT_DIR names an export explicitly. */
export function hasExplicitExportDir(argv: string[] = process.argv.slice(2), env = process.env): boolean {
  return argv.includes("--export") || !!env.AC_EXPORT_DIR;
}

/**
 * Resolve the export directory: `--export <dir>`, then AC_EXPORT_DIR, then `data/export` if it exists, then the
 * one complete export directly inside `data/`. Throws ExportDirError if `data/` holds several.
 * Falls back to `data/export` (which callers then report as missing).
 */
export function resolveExportDir(argv: string[] = process.argv.slice(2), env = process.env, dataDir = DATA_DIR): string {
  const i = argv.indexOf("--export");
  if (i >= 0) {
    const value = argv[i + 1];
    if (!value) throw new Error("--export requires a directory argument");
    return resolve(value);
  }
  if (env.AC_EXPORT_DIR) return resolve(env.AC_EXPORT_DIR);
  const fallback = join(dataDir, "export");
  if (existsSync(fallback)) return fallback;
  const found = findExportDirs(dataDir);
  if (found.length > 1) throw new ExportDirError(`${found.length} exports found in data/; choose one with --export <dir> or AC_EXPORT_DIR.`);
  return found[0] ?? fallback;
}

/** Complete exports directly inside `dir` (default `data/`), by absolute path. Reads folder names only. */
export function findExportDirs(dir = DATA_DIR): string[] {
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
  } catch {
    return [];
  }
  return names
    .sort()
    .map((n) => join(dir, n))
    .filter((p) => validateExportDir(p).ok);
}

/** Export folders in the app's recent list (`data/build/recent.json`), whether or not they still exist. */
export function recentExportDirs(buildRoot = join(DATA_DIR, "build")): string[] {
  try {
    const v = JSON.parse(readFileSync(join(buildRoot, "recent.json"), "utf8")) as unknown;
    return Array.isArray(v) ? v.map((e) => (e && typeof e === "object" ? (e as { dir?: unknown }).dir : null)).filter((d): d is string => typeof d === "string" && isAbsolute(d)) : [];
  } catch {
    return [];
  }
}

/** Absolute paths with duplicates (also via symlinks) removed, first occurrence kept. */
export function uniqueDirs(dirs: string[]): string[] {
  const seen = new Set<string>();
  return dirs.filter((d) => {
    let real: string;
    try {
      real = realpathSync(d);
    } catch {
      real = resolve(d);
    }
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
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
