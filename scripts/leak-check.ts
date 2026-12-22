/**
 * Leak check: finds export values in files that would be committed.
 * Prints file:line, match kind and count only, never the matched value.
 *
 *   bun scripts/leak-check.ts            # all tracked + untracked, non-ignored files
 *   bun scripts/leak-check.ts --staged   # staged content (used by the pre-commit hook)
 *
 * Compares against every export it knows of: each complete export directly inside data/, plus the exports in the
 * app's recent list (data/build/recent.json). `--export <dir>` or AC_EXPORT_DIR checks only that one export.
 * Fails with exit code 2 if there is no complete export to compare against, so the pre-commit hook can't pass
 * without checking anything. Exception: on a machine that never held an export (a contributor's clone, see
 * neverHadExport) there is nothing that could leak, so it passes with a notice.
 *
 * Allow a false positive by adding the sha256 of the lowercased value to scripts/config/leak-allowlist.json
 * (use `--hash-hits` to print the hashes of the hits, which are not reversible).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DATA_DIR, findExportDirs, hasExplicitExportDir, recentExportDirs, REPO_ROOT, resolveExportDir, uniqueDirs, validateExportDir } from "../src/lib/export-dir";
import { classifyString } from "../src/lib/classify";
import { listSources, ProjectZipError, readSource } from "../src/lib/sources";
import { isTechnicalKey } from "../src/lib/technical";
import { walk } from "../src/lib/walk";

/** Entities whose string fields identify people or organizations: their single words count as tokens. */
const IDENTITY_ENTITIES = new Set(["users", "companies"]);
const IDENTITY_KEY = /(first_name|last_name|display_name|full_name|email|company|address|phone|street|city)/i;
const MIN_VALUE_LEN = 10;
const MIN_SPECIAL_LEN = 6;
const MIN_TOKEN_LEN = 4;
const MAX_VALUE_LEN = 200;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();

export interface Needles {
  values: Set<string>;
  tokens: Set<string>;
}

export interface NeedleSource {
  entity: string;
  root: unknown;
}

/**
 * Collect strings that must not appear in committed files:
 * - values: whole strings of >= 10 chars, plus emails, email domains and URLs (>= 6 chars)
 * - tokens: single words from identity data (users, companies, emails, extra names), minus common dictionary words
 */
export function collectNeedles(sources: NeedleSource[], extra: string[] = [], commonWords: Set<string> = new Set()): Needles {
  const values = new Set<string>();
  const tokens = new Set<string>();
  const keys = new Set<string>();
  const addTokens = (s: string) => {
    for (const t of s.split(/[^\p{L}\p{N}]+/u)) if (t.length >= MIN_TOKEN_LEN && !/^\d+$/.test(t)) tokens.add(t);
  };
  for (const { entity, root } of sources) {
    const identity = IDENTITY_ENTITIES.has(entity);
    walk(root, (v) => {
      if (v.key !== null) keys.add(norm(v.key));
      if (v.type !== "string" || isTechnicalKey(v.key)) return;
      const s = norm(v.value as string);
      if (s.length > MAX_VALUE_LEN) return;
      const shape = classifyString(s);
      if (shape === "email") {
        values.add(s);
        const domain = s.split("@")[1];
        if (domain && domain.length >= MIN_SPECIAL_LEN) values.add(domain);
        addTokens(s);
        return;
      }
      if (shape === "url") {
        if (s.length >= MIN_SPECIAL_LEN) values.add(s);
        return;
      }
      if (shape === "numeric" || shape === "iso-date" || shape === "iso-datetime" || shape === "date-other" || shape === "empty") return;
      if (s.length >= MIN_VALUE_LEN) values.add(s);
      if (identity || (v.key !== null && IDENTITY_KEY.test(v.key))) addTokens(s);
    });
  }
  for (const e of extra) {
    const s = norm(e);
    if (s.length >= MIN_VALUE_LEN) values.add(s);
    addTokens(s);
  }
  for (const k of keys) {
    values.delete(k);
    tokens.delete(k);
  }
  for (const w of commonWords) {
    tokens.delete(w);
    values.delete(w); // single dictionary words like "discussion"
  }
  return { values, tokens };
}

/** Common English words (system dictionary), lowercased. Empty if unavailable. */
export function loadCommonWords(path = "/usr/share/dict/words"): Set<string> {
  if (!existsSync(path)) return new Set();
  return new Set(readFileSync(path, "utf8").split("\n").map((w) => w.trim().toLowerCase()).filter(Boolean));
}

/**
 * Needles of an export: every JSON source (project JSON read from the zips in memory) plus the zip file names.
 * Throws ProjectZipError if a project zip can't be read.
 */
export function exportNeedles(exportDir: string, commonWords: Set<string> = loadCommonWords()): Needles {
  const roots: NeedleSource[] = listSources(exportDir).map((s) => ({ entity: s.entity, root: readSource(s) }));
  // Zip file names contain project slugs: treat them as sensitive too.
  const projectsDir = join(exportDir, "projects");
  const zipNames = existsSync(projectsDir) ? readdirSync(projectsDir).filter((f) => f.toLowerCase().endsWith(".zip")).map((f) => f.replace(/-\d+\.zip$/i, "").replace(/[-_]+/g, " ")) : [];
  return collectNeedles(roots, zipNames, commonWords);
}

/**
 * The exports to compare against. `--export` or AC_EXPORT_DIR: only that one, which must be complete.
 * Otherwise every complete export directly inside `dataDir`, plus those in the app's recent list.
 * Errors are value-free: they say where a folder came from, never its path.
 */
export function exportsToCheck(
  args: string[],
  env: Record<string, string | undefined> = process.env,
  dataDir = DATA_DIR,
): { dirs: string[]; skippedRecent: number } | { error: string[] } | { skip: string[] } {
  if (hasExplicitExportDir(args, env)) {
    const dir = resolveExportDir(args, env, dataDir);
    const check = validateExportDir(dir);
    if (check.ok) return { dirs: [dir], skippedRecent: 0 };
    const from = args.includes("--export") ? "the folder given by --export" : "the folder in AC_EXPORT_DIR";
    const why = existsSync(dir) ? `is not a complete export (missing: ${check.missing.join(", ")})` : "does not exist";
    return { error: [`${from} ${why}, so there is nothing to compare against.`, "FAILED."] };
  }
  const recent = recentExportDirs(join(dataDir, "build"));
  const recentOk = recent.filter((d) => validateExportDir(d).ok);
  const dirs = uniqueDirs([...findExportDirs(dataDir), ...recentOk]);
  if (!dirs.length && neverHadExport(dataDir, recent))
    return {
      skip: [
        "no export on this machine (data/ is empty and no export was ever opened), so there is no data that could leak.",
        "Skipped. Contributors without an export can commit; use only the invented sample export (bun run sample).",
      ],
    };
  if (!dirs.length)
    return {
      error: [
        "no complete export found in data/ or in the app's recent list, so there is nothing to compare against.",
        "FAILED. Put your export in data/, open it once in the app, or name it with --export <dir> or AC_EXPORT_DIR.",
      ],
    };
  return { dirs, skippedRecent: recent.length - recentOk.length };
}

/**
 * True on a machine that never held an export: data/ is missing or contains nothing but build/ (and dotfiles),
 * and the app's recent list names no folder other than the repository's sample export. Anything else in data/,
 * such as a moved or incomplete export, keeps the check failing.
 */
export function neverHadExport(dataDir: string, recent: string[]): boolean {
  let entries: string[];
  try {
    entries = readdirSync(dataDir).filter((n) => !n.startsWith(".") && n !== "build");
  } catch {
    entries = [];
  }
  const sample = resolve(dirname(dataDir), "sample-export");
  return entries.length === 0 && recent.every((d) => resolve(d) === sample);
}

export interface Hit {
  file: string;
  line: number;
  kind: "value" | "token";
  hash: string;
}

/** Find needles in a text. */
export function findHits(file: string, text: string, n: Needles, allow: Set<string>): Hit[] {
  const hits: Hit[] = [];
  const lower = text.normalize("NFC").toLowerCase();
  const lineOf = (idx: number) => lower.slice(0, idx).split("\n").length;
  for (const v of n.values) {
    const idx = lower.indexOf(v);
    if (idx >= 0) {
      const h = sha(v);
      if (!allow.has(h)) hits.push({ file, line: lineOf(idx), kind: "value", hash: h });
    }
  }
  const re = /[\p{L}\p{N}]+/gu;
  for (const m of lower.matchAll(re)) {
    if (m[0].length >= MIN_TOKEN_LEN && n.tokens.has(m[0])) {
      const h = sha(m[0]);
      if (!allow.has(h)) hits.push({ file, line: lineOf(m.index ?? 0), kind: "token", hash: h });
    }
  }
  return hits;
}

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
  return r.stdout.toString();
}

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

async function main() {
  const staged = process.argv.includes("--staged");
  const showHashes = process.argv.includes("--hash-hits");
  const args = process.argv.slice(2).filter((a) => a !== "--staged" && a !== "--hash-hits");
  const fail = (...lines: string[]): never => {
    for (const l of lines) console.error(`leak-check: ${l}`);
    process.exit(2);
  };
  const chosen = exportsToCheck(args);
  if ("error" in chosen) return fail(...chosen.error);
  if ("skip" in chosen) {
    for (const l of chosen.skip) console.log(`leak-check: ${l}`);
    return;
  }
  const { dirs: exportDirs, skippedRecent } = chosen;
  if (skippedRecent) console.log(`leak-check: ${skippedRecent} export(s) from the app's recent list no longer found (skipped).`);
  const common = loadCommonWords();
  const needles: Needles = { values: new Set(), tokens: new Set() };
  exportDirs.forEach((d, i) => {
    let n: Needles;
    try {
      n = exportNeedles(d, common);
    } catch (e) {
      if (e instanceof ProjectZipError) fail(`export ${i + 1} of ${exportDirs.length}: ${e.message}`);
      throw e;
    }
    for (const v of n.values) needles.values.add(v);
    for (const t of n.tokens) needles.tokens.add(t);
  });
  const allowPath = join(REPO_ROOT, "scripts/config/leak-allowlist.json");
  const allow = new Set<string>(existsSync(allowPath) ? (JSON.parse(readFileSync(allowPath, "utf8")) as string[]) : []);

  const files = (staged ? git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]) : git(["ls-files", "-co", "--exclude-standard"]))
    .split("\n")
    .filter(Boolean)
    .filter((f) => !f.startsWith("data/"));
  const hits: Hit[] = [];
  for (const f of files) {
    let buf: Buffer;
    if (staged) {
      const r = Bun.spawnSync(["git", "show", `:${f}`], { cwd: REPO_ROOT, stdout: "pipe" });
      buf = Buffer.from(r.stdout);
    } else {
      const p = join(REPO_ROOT, f);
      if (!existsSync(p)) continue;
      buf = readFileSync(p);
    }
    if (isBinary(buf)) continue;
    hits.push(...findHits(f, buf.toString("utf8"), needles, allow));
  }
  console.log(`leak-check: ${files.length} file(s) checked against ${needles.values.size} values and ${needles.tokens.size} tokens from ${exportDirs.length} export(s).`);
  if (!hits.length) {
    console.log("leak-check: no hits.");
    return;
  }
  const seen = new Set<string>();
  for (const h of hits) {
    const id = `${h.file}:${h.line}:${h.kind}${showHashes ? h.hash : ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    console.log(`  HIT ${h.file}:${h.line} (${h.kind})${showHashes ? ` sha256=${h.hash}` : ""}`);
  }
  console.error(`leak-check: ${hits.length} hit(s). Review these lines. If a hit is a false positive, allowlist it by hash.`);
  process.exit(1);
}

if (import.meta.main) await main();
