/**
 * Leak check: finds export values in files that would be committed.
 * Prints file:line, match kind and count only, never the matched value.
 *
 *   bun scripts/leak-check.ts            # all tracked + untracked, non-ignored files
 *   bun scripts/leak-check.ts --staged   # staged content (used by the pre-commit hook)
 *
 * It needs a complete export to compare against (`--export <dir>`, AC_EXPORT_DIR, or data/export) and fails
 * with exit code 2 if there is none, so the pre-commit hook can't pass without checking anything.
 *
 * Allow a false positive by adding the sha256 of the lowercased value to scripts/config/leak-allowlist.json
 * (use `--hash-hits` to print the hashes of the hits, which are not reversible).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, resolveExportDir, validateExportDir } from "../src/lib/export-dir";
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
  const exportDir = resolveExportDir(process.argv.slice(2).filter((a) => a !== "--staged" && a !== "--hash-hits"));
  const check = validateExportDir(exportDir);
  if (!check.ok) {
    // Name where the folder came from, not its path (a path given by the user may contain names).
    const from = process.argv.includes("--export") ? "the folder given by --export" : process.env.AC_EXPORT_DIR ? "the folder in AC_EXPORT_DIR" : "data/export";
    const why = existsSync(exportDir) ? `is not a complete export (missing: ${check.missing.join(", ")})` : "does not exist";
    console.error(`leak-check: ${from} ${why}, so there is nothing to compare against.`);
    console.error("leak-check: FAILED. Point it at your export with --export <dir>, or set AC_EXPORT_DIR (the pre-commit hook uses AC_EXPORT_DIR, else data/export).");
    process.exit(2);
  }
  let needles: Needles;
  try {
    needles = exportNeedles(exportDir);
  } catch (e) {
    if (e instanceof ProjectZipError) {
      console.error(`leak-check: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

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
  console.log(`leak-check: ${files.length} file(s) checked against ${needles.values.size} values and ${needles.tokens.size} tokens.`);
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
