/** `bun run import [--export <dir>]`: check the project zips, import into SQLite (reading the zips in memory), check counts. Prints counts and key paths only. */
import { mdTable } from "../src/lib/report";
import { resolveExportDir, validateExportDir } from "../src/lib/export-dir";
import { formatZipCheck } from "../src/lib/zip";
import { importExport } from "../src/import/import";
import { relative } from "node:path";

const exportDir = resolveExportDir();
const check = validateExportDir(exportDir);
if (!check.ok) {
  console.error(`import: not a complete export directory (missing: ${check.missing.join(", ")})`);
  process.exit(1);
}
const r = importExport(exportDir);
console.log(formatZipCheck(r.zips));
console.log(`\nimport: ${relative(process.cwd(), r.dbPath)} in ${r.ms} ms`);
console.log(`\nValidation issues (${r.issues.length} distinct):`);
console.log(r.issues.length ? mdTable(["entity", "path", "kind", "expected", "actual", "count"], r.issues.map((i) => [i.entity, i.path, i.kind, i.expected ?? "", i.actual ?? "", i.count])) : "none");
console.log(`Rejected records: ${r.rejected}. Unsafe file locations: ${r.unsafeLocations}. Missing files: ${r.missingFiles}.`);
console.log(`Sanitizer: ${JSON.stringify(r.sanitize)}`);
console.log("\nCount check:");
console.log(mdTable(["table", "source", "imported", "rejected", "ok"], r.check.rows.map((c) => [c.what, c.source, c.imported, c.rejected, c.ok ? "yes" : "NO"])));
console.log(r.check.ok ? "Count check passed." : "COUNT CHECK FAILED.");
process.exit(r.check.ok ? 0 : 1);
