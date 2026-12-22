/**
 * Key-name check, to run BEFORE reading generated types.
 * Flags property names that look like data (emails, numeric ids, UUIDs, hashes, dates, free text),
 * objects with unusually many keys, and map-like paths (keys that vary from object to object).
 * Also scans generated .ts files for suspicious property names and literal types.
 * Prints masked key paths and counts only, never key names that were flagged.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { flagKey, type KeyFlag } from "../src/lib/classify";
import { buildDirFor, resolveExportDir } from "../src/lib/export-dir";
import { bump, mdTable, writeReport } from "../src/lib/report";
import { listSources, readSource, recordsOf } from "../src/lib/sources";
import { walk } from "../src/lib/walk";

export const MANY_KEYS = 60;
export const MAP_MIN_DISTINCT = 30;

/** Mask flagged keys so paths stay value-free. */
export function maskKey(k: string): string | null {
  const f = flagKey(k);
  return f.length ? `<${f[0]}>` : null;
}

export interface KeyFinding {
  entity: string;
  parentPath: string;
  flag: KeyFlag | "many-keys" | "map-like";
  count: number;
}

/** Analyse records of one entity. */
export function analyseKeys(entity: string, records: unknown[]): KeyFinding[] {
  const counts = new Map<string, number>(); // `${parentPath}\t${flag}`
  const keysAt = new Map<string, Map<string, number>>(); // parentPath -> key -> objects containing it
  const objectsAt = new Map<string, number>();
  const maxKeys = new Map<string, number>();
  for (const r of records) {
    walk(
      r,
      (v) => {
        if (v.type === "object") {
          const n = Object.keys(v.value as object).length;
          bump(objectsAt, v.path);
          if (n > (maxKeys.get(v.path) ?? 0)) maxKeys.set(v.path, n);
          const m = keysAt.get(v.path) ?? new Map<string, number>();
          for (const k of Object.keys(v.value as object)) bump(m, k);
          keysAt.set(v.path, m);
        }
        if (v.key === null) return;
        for (const f of flagKey(v.key)) bump(counts, `${v.parentPath}\t${f}`);
      },
      { keyMask: maskKey },
    );
  }
  const out: KeyFinding[] = [...counts].map(([k, count]) => {
    const [parentPath, flag] = k.split("\t") as [string, KeyFlag];
    return { entity, parentPath, flag, count };
  });
  for (const [path, n] of maxKeys) if (n > MANY_KEYS) out.push({ entity, parentPath: path, flag: "many-keys", count: n });
  for (const [path, keys] of keysAt) {
    const objects = objectsAt.get(path) ?? 0;
    const rare = [...keys.values()].filter((c) => c === 1).length;
    // Many distinct keys, most of them seen in only one object: keys are probably data.
    if (keys.size >= MAP_MIN_DISTINCT && objects > 1 && rare / keys.size > 0.5) out.push({ entity, parentPath: path, flag: "map-like", count: keys.size });
  }
  return out;
}

export interface TsFinding {
  file: string;
  line: number;
  issue: "quoted-property" | "flagged-property" | "string-literal-type" | "number-literal-type";
}

/** Scan quicktype TypeScript output for suspicious names or literal types. Returns file/line only. */
export function scanTypes(file: string, text: string): TsFinding[] {
  const out: TsFinding[] = [];
  text.split("\n").forEach((line, i) => {
    const prop = /^\s+(?:readonly\s+)?("?)([^"?:]+)\1\??:\s*(.*)$/.exec(line);
    if (prop) {
      if (prop[1]) out.push({ file, line: i + 1, issue: "quoted-property" });
      else if (flagKey(prop[2]!.trim()).length) out.push({ file, line: i + 1, issue: "flagged-property" });
      const type = prop[3]!;
      if (/(^|[|<,(]\s*)"[^"]*"/.test(type)) out.push({ file, line: i + 1, issue: "string-literal-type" });
      if (/(^|[|<,(]\s*)-?\d+(\.\d+)?\s*([|;>,)]|$)/.test(type)) out.push({ file, line: i + 1, issue: "number-literal-type" });
    } else if (/=\s*"|\|\s*"/.test(line)) {
      out.push({ file, line: i + 1, issue: "string-literal-type" });
    }
  });
  return out;
}

async function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const byEntity = new Map<string, unknown[]>();
  for (const s of listSources(exportDir)) {
    const list = byEntity.get(s.entity) ?? [];
    list.push(...recordsOf(readSource(s)));
    byEntity.set(s.entity, list);
  }
  const findings = [...byEntity].flatMap(([e, r]) => analyseKeys(e, r));

  const tsFindings: TsFinding[] = [];
  for (const sub of ["sources", "merged"]) {
    const dir = join(buildDir, "types", sub);
    for (const f of readdirSync(dir)) tsFindings.push(...scanTypes(`${sub}/${f}`, readFileSync(join(dir, f), "utf8")));
  }
  const tsByIssue = new Map<string, number>();
  for (const t of tsFindings) bump(tsByIssue, t.issue);

  const clean = findings.length === 0 && tsFindings.length === 0;
  const md = [
    "# Key-name check\n",
    findings.length ? mdTable(["entity", "parent path (masked)", "flag", "count"], findings.map((f) => [f.entity, f.parentPath || "<record>", f.flag, f.count])) : "Raw JSON: no suspicious property names.\n",
    tsFindings.length ? `\nGenerated types: ${tsFindings.length} finding(s): ${JSON.stringify(Object.fromEntries(tsByIssue))}\n` : "\nGenerated types: no findings.\n",
    `\nResult: ${clean ? "CLEAN" : "NOT CLEAN — handle these paths as maps before reading types"}\n`,
  ].join("\n");
  writeReport(buildDir, "key-check", { clean, findings, tsFindings }, md);
  console.log(md);
  process.exit(clean ? 0 : 1);
}

if (import.meta.main) await main();
