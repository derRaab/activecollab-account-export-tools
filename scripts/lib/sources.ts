import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findInnerFolder, listProjectZips, PROJECT_JSON_FILES, type InnerFolder } from "./zip";

export type SourceKind = "top" | "project" | "upload-index";

export interface Source {
  /** Value-free label, safe to print: `top/users.json`, `project#123/tasks.json`, `upload/files_index.json`. */
  label: string;
  /** Entity name derived from the generic file name, e.g. `tasks`. */
  entity: string;
  kind: SourceKind;
  path: string;
  projectId?: number;
  inner?: InnerFolder;
}

const SAFE_FILE_NAME = /^[a-z_]+\.json$/;

export class MissingUnzipError extends Error {}

/** All JSON sources of an export. Project sources come from the unzipped sibling folders. */
export function listSources(exportDir: string): Source[] {
  const sources: Source[] = [];
  let unnamed = 0;
  for (const name of readdirSync(exportDir).sort()) {
    if (!name.toLowerCase().endsWith(".json")) continue;
    if (SAFE_FILE_NAME.test(name)) {
      sources.push({ label: `top/${name}`, entity: name.replace(/\.json$/, ""), kind: "top", path: join(exportDir, name) });
    } else {
      // Unknown, non-generic file name: never print it.
      unnamed++;
      sources.push({ label: `top/#unnamed-${unnamed}`, entity: `unnamed_${unnamed}`, kind: "top", path: join(exportDir, name) });
    }
  }
  const idx = join(exportDir, "upload/files_index.json");
  if (existsSync(idx)) sources.push({ label: "upload/files_index.json", entity: "files_index", kind: "upload-index", path: idx });

  const { zips } = listProjectZips(exportDir);
  const missing: number[] = [];
  for (const z of zips) {
    const found = findInnerFolder(z.folderPath);
    if (!found) {
      missing.push(z.projectId);
      continue;
    }
    for (const f of PROJECT_JSON_FILES) {
      const p = join(found.path, f);
      if (!existsSync(p)) continue; // reported by the unzip check
      sources.push({
        label: `project#${z.projectId}/${f}`,
        entity: f.replace(/\.json$/, ""),
        kind: "project",
        path: p,
        projectId: z.projectId,
        inner: found.inner,
      });
    }
  }
  if (missing.length) {
    throw new MissingUnzipError(`${missing.length} project zip(s) not unzipped (project ids: ${missing.join(", ")}). Run \`bun run unzip\` first.`);
  }
  return sources;
}

/** Parse a source as JSON. Errors name the label only. */
export function readSource(s: Source): unknown {
  let text: string;
  try {
    text = readFileSync(s.path, "utf8");
  } catch {
    throw new Error(`${s.label}: cannot read file`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    const pos = e instanceof SyntaxError ? (/position (\d+)/.exec(e.message)?.[1] ?? "?") : "?";
    throw new Error(`${s.label}: invalid JSON near byte offset ${pos}`);
  }
}

/** Records of a source: array root → elements, object root → [root]. */
export function recordsOf(root: unknown): unknown[] {
  if (Array.isArray(root)) return root;
  if (root !== null && typeof root === "object") return [root];
  return [];
}
