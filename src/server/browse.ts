/** Folder browser for choosing an export: lists directories only, never file names or contents. */
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DEFAULT_EXPORT_DIR, REPO_ROOT, validateExportDir } from "../lib/export-dir";

export interface DirListing {
  path: string;
  parent: string | null;
  isExport: boolean;
  /** Missing parts if this is not an export. */
  missing: string[];
  dirs: { name: string; path: string; isExport: boolean }[];
  /** Listing failed (no permission, not a directory). */
  error: "not-found" | "not-readable" | null;
  shortcuts: { kind: "home" | "default" | "sample"; label: string; path: string }[];
}

const MAX_DIRS = 2000;
/** Where `bun run sample` writes the invented sample export. */
export const SAMPLE_EXPORT_DIR = join(REPO_ROOT, "sample-export");

const isDirectory = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** List `input`, or `start` (e.g. the folder next to the last opened export), or the home folder. */
export function listDir(input: string | null, start?: string | null): DirListing {
  const path = input && isAbsolute(input) ? resolve(input) : start && isAbsolute(start) ? resolve(start) : homedir();
  const parent = dirname(path) === path ? null : dirname(path);
  // Shortcuts to folders that exist: the default export location, and the invented sample (`bun run sample`).
  const shortcuts: DirListing["shortcuts"] = [
    { kind: "home" as const, label: "Home", path: homedir() },
    { kind: "default" as const, label: "Default export (data/export)", path: DEFAULT_EXPORT_DIR },
    { kind: "sample" as const, label: "Sample export (invented data)", path: SAMPLE_EXPORT_DIR },
  ].filter((s) => s.kind === "home" || isDirectory(s.path));
  const base = { path, parent, shortcuts };
  let isDir = false;
  try {
    isDir = statSync(path).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return { ...base, isExport: false, missing: [], dirs: [], error: "not-found" };
  const check = validateExportDir(path);
  let names: string[];
  try {
    names = readdirSync(path, { withFileTypes: true })
      .filter((d) => !d.name.startsWith("."))
      .filter((d) => {
        if (d.isDirectory()) return true;
        if (!d.isSymbolicLink()) return false;
        try {
          return statSync(join(path, d.name)).isDirectory();
        } catch {
          return false;
        }
      })
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }))
      .slice(0, MAX_DIRS);
  } catch {
    return { ...base, isExport: check.ok, missing: check.missing, dirs: [], error: "not-readable" };
  }
  // Inside an export, don't list its folders (projects/ holds customer names): there is nothing to choose there.
  const dirs = check.ok ? [] : names.map((name) => ({ name, path: join(path, name), isExport: validateExportDir(join(path, name)).ok }));
  return { ...base, isExport: check.ok, missing: check.ok ? [] : check.missing, dirs, error: null };
}
