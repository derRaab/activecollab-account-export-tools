import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listProjectZips, openProjectZip, PROJECT_JSON_FILES, type InnerFolder } from "./zip";
import { readZipEntry, ZipError, type ZipEntry } from "./zip-reader";

export type SourceKind = "top" | "project" | "upload-index";

export interface Source {
  /** Value-free label, safe to print: `top/users.json`, `project#123/tasks.json`, `upload/files_index.json`. */
  label: string;
  /** Entity name derived from the generic file name, e.g. `tasks`. */
  entity: string;
  kind: SourceKind;
  /** The JSON file, or for project sources the zip that holds `entry`. */
  path: string;
  /** Project sources: the member inside the zip at `path`. */
  entry?: ZipEntry;
  projectId?: number;
  inner?: InnerFolder;
}

const SAFE_FILE_NAME = /^[a-z_]+\.json$/;

/** Project zips that can't be read. The message lists project ids and problem codes only. */
export class ProjectZipError extends Error {}

/**
 * All JSON sources of an export. Project sources are members of the project zips, read in memory.
 * Throws ProjectZipError if a project zip can't be used (see `openProjectZip`).
 */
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

  const { zips, duplicateIds } = listProjectZips(exportDir);
  const failed: string[] = [];
  for (const z of zips) {
    if (duplicateIds.includes(z.projectId)) {
      failed.push(`${z.projectId} (duplicate-project-id)`);
      continue;
    }
    const o = openProjectZip(z);
    if (o.failure) {
      failed.push(`${z.projectId} (${o.failure})`);
      continue;
    }
    for (const f of PROJECT_JSON_FILES) {
      const entry = o.members.get(f);
      if (!entry) continue; // reported by checkProjectZips
      sources.push({
        label: `project#${z.projectId}/${f}`,
        entity: f.replace(/\.json$/, ""),
        kind: "project",
        path: z.zipPath,
        entry,
        projectId: z.projectId,
        inner: o.inner ?? undefined,
      });
    }
  }
  if (failed.length) throw new ProjectZipError(`${failed.length} project zip(s) can't be read (project ids: ${failed.join(", ")}). Run \`bun run check-zips\` for details.`);
  return sources;
}

/** The bytes of a source. Errors name the label and a technical code only. */
export function readSourceBytes(s: Source): Uint8Array {
  try {
    return s.entry ? readZipEntry(s.path, s.entry) : readFileSync(s.path);
  } catch (e) {
    throw new Error(`${s.label}: cannot read ${s.entry ? `zip member${e instanceof ZipError ? ` (${e.code})` : ""}` : "file"}`);
  }
}

/** Parse a source as JSON. Errors name the label only. */
export function readSource(s: Source): unknown {
  // ignoreBOM keeps a BOM in the text (like readFileSync), so JSON.parse still flags it.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(readSourceBytes(s));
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
