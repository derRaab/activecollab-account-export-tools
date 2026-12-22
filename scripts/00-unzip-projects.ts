/**
 * Extract every `projects/<name>.zip` into its sibling folder `projects/<name>/`.
 * Never overwrites: existing folders are skipped. Prints project ids and counts only.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveExportDir, validateExportDir } from "./lib/export-dir";
import { findInnerFolder, listProjectZips, PROJECT_JSON_FILES, unzipProject } from "./lib/zip";

const exportDir = resolveExportDir();
const check = validateExportDir(exportDir);
if (!existsSync(join(exportDir, "projects"))) {
  console.error(`unzip: not an export directory (missing: ${check.missing.join(", ")})`);
  process.exit(1);
}

const { zips, unparseable, duplicateIds } = listProjectZips(exportDir);
const counts = { unzipped: 0, skipped: 0, failed: 0 };
const incomplete: number[] = [];
for (const z of zips) {
  if (duplicateIds.includes(z.projectId)) {
    console.error(`  project#${z.projectId}: failed (duplicate project id in zip names)`);
    counts.failed++;
    continue;
  }
  const { outcome, problems } = unzipProject(z);
  counts[outcome]++;
  if (outcome === "failed" || problems.length) console.error(`  project#${z.projectId}: ${outcome}${problems.length ? ` [${problems.join(", ")}]` : ""}`);
  // Read-only completeness check of the folder (never fixes anything).
  const inner = findInnerFolder(z.folderPath);
  if (outcome !== "failed" && (!inner || PROJECT_JSON_FILES.some((f) => !existsSync(join(inner.path, f))))) incomplete.push(z.projectId);
}
console.log(`unzip: ${zips.length} zip(s): ${counts.unzipped} unzipped, ${counts.skipped} skipped (already present), ${counts.failed} failed.`);
if (unparseable) console.log(`unzip: ${unparseable} zip(s) without a trailing project id were ignored.`);
if (incomplete.length) console.log(`unzip: incomplete folders (project ids): ${incomplete.join(", ")}`);
process.exit(counts.failed || incomplete.length ? 1 : 0);
