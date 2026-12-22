/**
 * `bun run check-zips [--export <dir>]`: check every `projects/<name>.zip` without extracting anything.
 * Reads each zip's central directory, validates its members and decompresses the 16 JSON files in memory
 * (size and CRC-32 checked). Prints project ids, problem codes and counts only. Exit 1 on any failure.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveExportDir, validateExportDir } from "../src/lib/export-dir";
import { checkProjectZips, formatZipCheck } from "../src/lib/zip";

const exportDir = resolveExportDir();
if (!existsSync(join(exportDir, "projects"))) {
  console.error(`check-zips: not an export directory (missing: ${validateExportDir(exportDir).missing.join(", ")})`);
  process.exit(1);
}
const s = checkProjectZips(exportDir, { readData: true });
console.log(formatZipCheck(s));
process.exit(s.failed || s.incomplete.length ? 1 : 0);
