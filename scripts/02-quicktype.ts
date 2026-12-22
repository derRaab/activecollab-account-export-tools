/**
 * Run the pinned quicktype on every JSON source, and on merged per-entity samples.
 * Output: data/build/<exportKey>/types/{sources,merged}/*.ts. Prints labels and counts only.
 *
 * Paths listed in scripts/config/map-paths.json (from the key check) are objects whose keys are data;
 * they are converted to arrays of their values before quicktype sees them.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDirFor, REPO_ROOT, resolveExportDir } from "../src/lib/export-dir";
import { listSources, readSource, readSourceBytes, recordsOf, type Source } from "../src/lib/sources";

const QUICKTYPE = join(REPO_ROOT, "node_modules/.bin/quicktype");
const CONCURRENCY = 8;

export type MapPaths = Record<string, string[]>; // entity -> key paths (walk notation, relative to a record)

export function loadMapPaths(): MapPaths {
  const p = join(REPO_ROOT, "scripts/config/map-paths.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as MapPaths) : {};
}

/** Replace objects at the given record-relative paths with arrays of their values. */
export function applyMapPaths(value: unknown, paths: Set<string>, path = ""): unknown {
  if (Array.isArray(value)) return value.map((v) => applyMapPaths(v, paths, `${path}[]`));
  if (value === null || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  if (paths.has(path)) return Object.values(obj).map((v) => applyMapPaths(v, paths, `${path}.<key>`));
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, applyMapPaths(v, paths, path ? `${path}.${k}` : k)]));
}

export const pascal = (s: string) => s.replace(/(^|[_-])([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());

async function quicktype(src: string, out: string, topLevel: string): Promise<boolean> {
  const p = Bun.spawn([QUICKTYPE, "--lang", "ts", "--just-types", "--no-enums", "--telemetry", "disable", "--top-level", topLevel, "--src", src, "-o", out], {
    stdout: "ignore",
    stderr: "ignore", // stderr could echo input fragments: never print it
    env: { ...process.env, QUICKTYPE_TELEMETRY: "disable" },
  });
  return (await p.exited) === 0;
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
}

async function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const typesDir = join(buildDir, "types");
  const inputDir = join(buildDir, "quicktype-input");
  rmSync(typesDir, { recursive: true, force: true });
  rmSync(inputDir, { recursive: true, force: true });
  mkdirSync(join(typesDir, "sources"), { recursive: true });
  mkdirSync(join(typesDir, "merged"), { recursive: true });
  mkdirSync(inputDir, { recursive: true });

  const mapPaths = loadMapPaths();
  const sources = listSources(exportDir);
  const merged = new Map<string, unknown[]>();
  const jobs: { label: string; src: string; out: string; top: string }[] = [];

  const fileId = (s: Source) => s.label.replace(/[#/]/g, "_").replace(/\.json$/, "");
  for (const s of sources) {
    const paths = new Set(mapPaths[s.entity] ?? []);
    const root = readSource(s);
    const records = recordsOf(root).map((r) => applyMapPaths(r, paths));
    const list = merged.get(s.entity) ?? [];
    list.push(...records);
    merged.set(s.entity, list);
    let src = s.path;
    if (paths.size) {
      src = join(inputDir, `${fileId(s)}.json`);
      writeFileSync(src, JSON.stringify(Array.isArray(root) ? records : records[0]));
    } else if (s.entry) {
      // Project sources live inside a zip: hand quicktype a copy in the build directory.
      src = join(inputDir, `${fileId(s)}.json`);
      writeFileSync(src, readSourceBytes(s));
    }
    jobs.push({ label: s.label, src, out: join(typesDir, "sources", `${fileId(s)}.ts`), top: pascal(s.entity) });
  }
  for (const [entity, records] of merged) {
    const src = join(inputDir, `merged_${entity}.json`);
    writeFileSync(src, JSON.stringify(records));
    jobs.push({ label: `merged/${entity}`, src, out: join(typesDir, "merged", `${entity}.ts`), top: `${pascal(entity)}List` });
  }

  const failed: string[] = [];
  let done = 0;
  await pool(jobs, CONCURRENCY, async (j) => {
    if (!(await quicktype(j.src, j.out, j.top))) failed.push(j.label);
    if (++done % 100 === 0) console.log(`  ${done}/${jobs.length}`);
  });
  const empty = [...merged].filter(([, r]) => r.length === 0).map(([e]) => e);
  console.log(`quicktype: ${jobs.length - failed.length}/${jobs.length} succeeded (${sources.length} sources, ${merged.size} merged entities).`);
  if (empty.length) console.log(`quicktype: entities with zero records: ${empty.join(", ")}`);
  if (failed.length) console.log(`quicktype: failed: ${failed.sort().join(", ")}`);
  console.log("Do not read the types before `bun run analyze:keys` is clean.");
}

if (import.meta.main) await main();
