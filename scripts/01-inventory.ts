/** Inventory of an export from metadata only: counts, sizes, extensions. Never prints file names of uploads or zips. */
import { readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { buildDirFor, resolveExportDir, validateExportDir } from "../src/lib/export-dir";
import { bump, mdTable, writeReport } from "../src/lib/report";
import { listProjectZips, openProjectZip } from "../src/lib/zip";

const exportDir = resolveExportDir();
const buildDir = buildDirFor(exportDir);
const SAFE_NAME = /^[a-z_]+\.json$|^(projects|upload)$/;
const MONTH_DIR = /^\d{4}-\d{2}$/;

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}
const ext = (p: string) => extname(p).slice(1).toLowerCase() || "(none)";

const check = validateExportDir(exportDir);

// Top level
const top = readdirSync(exportDir, { withFileTypes: true })
  .filter((e) => e.name !== ".DS_Store")
  .map((e) => {
    const p = join(exportDir, e.name);
    const name = SAFE_NAME.test(e.name) ? e.name : "<non-generic name>";
    if (e.isDirectory()) {
      const files = walkFiles(p);
      return { name: `${name}/`, kind: "dir", files: files.length, bytes: files.reduce((s, f) => s + statSync(f).size, 0) };
    }
    return { name, kind: "file", files: 1, bytes: statSync(p).size };
  });

// Upload folder
const uploadDir = join(exportDir, "upload");
const uploadFiles = walkFiles(uploadDir).filter((f) => !f.endsWith(".DS_Store"));
const byExt = new Map<string, { files: number; bytes: number }>();
const byMonth = new Map<string, number>();
let uploadOtherDirs = 0;
let uploadNoDir = 0;
for (const f of uploadFiles) {
  const rel = relative(uploadDir, f).split("/");
  const size = statSync(f).size;
  const e = byExt.get(ext(f)) ?? { files: 0, bytes: 0 };
  byExt.set(ext(f), { files: e.files + 1, bytes: e.bytes + size });
  if (rel.length === 1) uploadNoDir++;
  else if (MONTH_DIR.test(rel[0]!) && rel.length === 2) bump(byMonth, rel[0]!);
  else uploadOtherDirs++;
}
const nameShape = (n: string) => n.replace(/\.[^.]+$/, "").replace(/[0-9a-f]/gi, "h");
const shapeCounts = new Map<string, number>();
for (const f of uploadFiles) {
  const base = f.split("/").pop()!;
  const s = nameShape(base);
  bump(shapeCounts, /^h+$/.test(s) ? `hex, length ${s.length}` : "other (not hex)");
}

// Projects
const { zips, unparseable, duplicateIds } = listProjectZips(exportDir);
const zipProblems = new Map<string, number>();
const userIds = new Set<number>();
const memberIds = new Set<number>();
let unreadable = 0;
let zipBytes = 0;
for (const z of zips) {
  zipBytes += statSync(z.zipPath).size;
  const { failure, problems, inner } = openProjectZip(z);
  if (failure) {
    unreadable++;
    bump(zipProblems, `failed: ${failure}`);
  }
  for (const p of problems) bump(zipProblems, p);
  if (inner) {
    userIds.add(inner.userId);
    memberIds.add(inner.memberId);
  }
}
// Entries in projects/ other than zips (e.g. folders extracted by older versions of these tools) are ignored.
const otherProjectEntries = readdirSync(join(exportDir, "projects")).filter((n) => !n.toLowerCase().endsWith(".zip") && n !== ".DS_Store").length;

const data = {
  exportDirValid: check,
  topLevel: top,
  upload: {
    files: uploadFiles.length,
    bytes: uploadFiles.reduce((s, f) => s + statSync(f).size, 0),
    monthDirs: byMonth.size,
    monthRange: [...byMonth.keys()].sort().filter((_, i, a) => i === 0 || i === a.length - 1),
    filesOutsideMonthDirs: uploadOtherDirs,
    filesAtUploadRoot: uploadNoDir,
    byExtension: Object.fromEntries([...byExt].sort((a, b) => b[1].files - a[1].files)),
    nameShapes: Object.fromEntries(shapeCounts),
  },
  projects: {
    zips: zips.length,
    zipBytes,
    unparseableZipNames: unparseable,
    duplicateProjectIds: duplicateIds,
    unreadable,
    otherEntriesIgnored: otherProjectEntries,
    zipProblems: Object.fromEntries(zipProblems),
    distinctUserIdsInFolderNames: userIds.size,
    distinctMemberIdsInFolderNames: memberIds.size,
  },
};

const md = [
  "# Inventory\n",
  `Export structure valid: ${check.ok}${check.missing.length ? ` (missing: ${check.missing.join(", ")})` : ""}\n`,
  "## Top level\n",
  mdTable(["entry", "kind", "files", "bytes"], top.map((t) => [t.name, t.kind, t.files, t.bytes])),
  "\n## upload/\n",
  `${data.upload.files} files, ${data.upload.bytes} bytes, ${data.upload.monthDirs} YYYY-MM dirs (${data.upload.monthRange.join(" .. ")}), ${uploadOtherDirs} files elsewhere, ${uploadNoDir} at upload/ root.\n`,
  mdTable(["extension", "files", "bytes"], [...byExt].sort((a, b) => b[1].files - a[1].files).map(([e, v]) => [e, v.files, v.bytes])),
  "\nFile name shapes (without extension):\n",
  mdTable(["shape", "files"], [...shapeCounts].map(([s, n]) => [s, n])),
  "\n## projects/\n",
  `${zips.length} zips (${zipBytes} bytes), ${unreadable} unreadable, ${unparseable} without a trailing id, duplicate ids: ${duplicateIds.length}. Other entries in projects/ (ignored): ${otherProjectEntries}.\n`,
  `Zip problems: ${zipProblems.size ? JSON.stringify(data.projects.zipProblems) : "none"}.\n`,
  `Distinct user ids / member ids in inner folder names: ${userIds.size} / ${memberIds.size}.\n`,
].join("\n");

const out = writeReport(buildDir, "inventory", data, md);
console.log(md);
console.log(`(written to ${relative(process.cwd(), out)}/inventory.{json,md})`);
