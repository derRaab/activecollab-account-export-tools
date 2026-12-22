/**
 * Structure report over ALL records: per entity and key path, presence, null rate, type mix,
 * string shapes, zero counts and (for technical fields only) distinct values.
 */
import { classifyString, looksLikeUnixSeconds } from "../src/lib/classify";
import { buildDirFor, resolveExportDir } from "../src/lib/export-dir";
import { bump, mdTable, pct, writeReport } from "../src/lib/report";
import { listSources, readSource, recordsOf } from "../src/lib/sources";
import { isTechnicalKey, MAX_DISTINCT_TECHNICAL, TECHNICAL_VALUE } from "../src/lib/technical";
import { jsonType, walk } from "../src/lib/walk";

export interface PathStats {
  present: number;
  nulls: number;
  types: Record<string, number>;
  shapes: Record<string, number>;
  zeros: number;
  unixSeconds: number;
  emptyArrays: number;
  minLen?: number;
  maxLen?: number;
  distinct?: Record<string, number> | "too-many" | "non-technical-values";
}

export interface EntityStats {
  sources: number;
  rootTypes: Record<string, number>;
  records: number;
  paths: Record<string, PathStats>;
}

export function analyseEntity(roots: unknown[]): EntityStats {
  const rootTypes = new Map<string, number>();
  const paths = new Map<string, { s: PathStats; types: Map<string, number>; shapes: Map<string, number>; distinct: Map<string, number> | null; techOk: boolean }>();
  let records = 0;
  for (const root of roots) {
    bump(rootTypes, jsonType(root));
    for (const r of recordsOf(root)) {
      records++;
      walk(r, (v) => {
        if (v.path === "" && v.type === "object") return;
        if (v.path === "") v = { ...v, path: "(record value)" };
        let p = paths.get(v.path);
        if (!p) {
          p = { s: { present: 0, nulls: 0, types: {}, shapes: {}, zeros: 0, unixSeconds: 0, emptyArrays: 0 }, types: new Map(), shapes: new Map(), distinct: isTechnicalKey(v.key) ? new Map() : null, techOk: true };
          paths.set(v.path, p);
        }
        const s = p.s;
        s.present++;
        bump(p.types, v.type);
        if (v.type === "null") s.nulls++;
        if (v.type === "integer" || v.type === "number") {
          const n = v.value as number;
          if (n === 0) s.zeros++;
          if (looksLikeUnixSeconds(n)) s.unixSeconds++;
        }
        if (v.type === "array" && (v.value as unknown[]).length === 0) s.emptyArrays++;
        if (v.type === "string") {
          const str = v.value as string;
          bump(p.shapes, classifyString(str));
          s.minLen = Math.min(s.minLen ?? Infinity, str.length);
          s.maxLen = Math.max(s.maxLen ?? 0, str.length);
          if (p.distinct) {
            if (TECHNICAL_VALUE.test(str)) bump(p.distinct, str === "" ? "(empty)" : str);
            else p.techOk = false;
          }
        } else if (p.distinct && (v.type === "integer" || v.type === "boolean")) {
          bump(p.distinct, String(v.value));
        }
      });
    }
  }
  const out: Record<string, PathStats> = {};
  for (const [path, p] of [...paths].sort(([a], [b]) => a.localeCompare(b))) {
    p.s.types = Object.fromEntries(p.types);
    p.s.shapes = Object.fromEntries(p.shapes);
    if (p.distinct) p.s.distinct = !p.techOk ? "non-technical-values" : p.distinct.size > MAX_DISTINCT_TECHNICAL ? "too-many" : Object.fromEntries([...p.distinct].sort());
    out[path] = p.s;
  }
  return { sources: roots.length, rootTypes: Object.fromEntries(rootTypes), records, paths: out };
}

function describe(e: EntityStats, path: string, s: PathStats): (string | number)[] {
  const types = Object.entries(s.types).map(([t, n]) => (Object.keys(s.types).length > 1 ? `${t} ${n}` : t)).join(", ");
  const shapes = Object.entries(s.shapes).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
  const parentCount = path.includes("[]") ? s.present : e.records;
  const notes: string[] = [];
  if (Object.keys(s.types).filter((t) => t !== "null").length > 1) notes.push("MIXED");
  if (s.zeros) notes.push(`zero ${s.zeros}`);
  if (s.unixSeconds) notes.push(`unix-ts ${s.unixSeconds}`);
  if (s.emptyArrays) notes.push(`empty [] ${s.emptyArrays}`);
  if (s.distinct) notes.push(`values: ${typeof s.distinct === "string" ? s.distinct : Object.entries(s.distinct).map(([k, n]) => `${k}=${n}`).join(" ")}`);
  return [path, path.includes("[]") ? `${s.present}` : pct(s.present, parentCount), pct(s.nulls, s.present), types, shapes, s.minLen !== undefined ? `${s.minLen}-${s.maxLen}` : "", notes.join("; ")];
}

async function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const byEntity = new Map<string, unknown[]>();
  for (const s of listSources(exportDir)) {
    const l = byEntity.get(s.entity) ?? [];
    l.push(readSource(s));
    byEntity.set(s.entity, l);
  }
  const stats: Record<string, EntityStats> = {};
  for (const [e, roots] of [...byEntity].sort()) stats[e] = analyseEntity(roots);

  const md = ["# Structure\n", "Presence: % of records (for nested array paths: absolute count). Null: % of present. Lengths: string length range.\n"];
  for (const [e, s] of Object.entries(stats)) {
    md.push(`\n## ${e}\n`, `${s.records} records from ${s.sources} source(s); root types: ${JSON.stringify(s.rootTypes)}\n`);
    md.push(mdTable(["path", "present", "null", "types", "string shapes", "len", "notes"], Object.entries(s.paths).map(([p, ps]) => describe(s, p, ps))));
  }
  writeReport(buildDir, "structure", stats, md.join("\n"));
  console.log(md.join("\n"));
}

if (import.meta.main) await main();
