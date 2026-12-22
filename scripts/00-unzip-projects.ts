/**
 * Extract every `projects/<name>.zip` into its sibling folder `projects/<name>/`.
 * Never overwrites: existing folders are skipped. Prints project ids and counts only.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveExportDir, validateExportDir } from "../src/lib/export-dir";
import { formatUnzipSummary, unzipAll } from "../src/lib/unzip";

const exportDir = resolveExportDir();
if (!existsSync(join(exportDir, "projects"))) {
  console.error(`unzip: not an export directory (missing: ${validateExportDir(exportDir).missing.join(", ")})`);
  process.exit(1);
}
const s = unzipAll(exportDir);
console.log(formatUnzipSummary(s));
process.exit(s.failed || s.incomplete.length ? 1 : 0);
