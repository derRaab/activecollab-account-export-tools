import { existsSync } from "node:fs";
import { join } from "node:path";
import { findInnerFolder, listProjectZips, PROJECT_JSON_FILES, unzipProject } from "./zip";

export interface UnzipSummary {
  zips: number;
  unzipped: number;
  skipped: number;
  failed: number;
  unparseable: number;
  /** Project id + reason, value-free. */
  messages: string[];
  incomplete: number[];
}

/** Extract all project zips next to themselves. Never overwrites existing folders. */
export function unzipAll(exportDir: string): UnzipSummary {
  const { zips, unparseable, duplicateIds } = listProjectZips(exportDir);
  const s: UnzipSummary = { zips: zips.length, unzipped: 0, skipped: 0, failed: 0, unparseable, messages: [], incomplete: [] };
  for (const z of zips) {
    if (duplicateIds.includes(z.projectId)) {
      s.failed++;
      s.messages.push(`project#${z.projectId}: failed (duplicate project id in zip names)`);
      continue;
    }
    const { outcome, problems } = unzipProject(z);
    s[outcome]++;
    if (outcome === "failed" || problems.length) s.messages.push(`project#${z.projectId}: ${outcome}${problems.length ? ` [${problems.join(", ")}]` : ""}`);
    const inner = findInnerFolder(z.folderPath);
    if (outcome !== "failed" && (!inner || PROJECT_JSON_FILES.some((f) => !existsSync(join(inner.path, f))))) s.incomplete.push(z.projectId);
  }
  return s;
}

export function formatUnzipSummary(s: UnzipSummary): string {
  const lines = [...s.messages.map((m) => `  ${m}`), `unzip: ${s.zips} zip(s): ${s.unzipped} unzipped, ${s.skipped} skipped (already present), ${s.failed} failed.`];
  if (s.unparseable) lines.push(`unzip: ${s.unparseable} zip(s) without a trailing project id were ignored.`);
  if (s.incomplete.length) lines.push(`unzip: incomplete folders (project ids): ${s.incomplete.join(", ")}`);
  return lines.join("\n");
}
