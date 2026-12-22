/**
 * Flags fields that look like secrets, by field name, plus value-shape counts (never values).
 * Also lists URL query parameter NAMES of URL fields, to see whether URLs carry access tokens.
 * Writes scripts/config/secret-fields.json (entity.path list) for the importer to exclude.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { classifyString } from "../src/lib/classify";
import { buildDirFor, REPO_ROOT, resolveExportDir } from "../src/lib/export-dir";
import { loadExport } from "../src/lib/load";
import { bump, mdTable, writeReport } from "../src/lib/report";
import { walk } from "../src/lib/walk";

export const SECRET_NAME = /(pass(word|wd)?|hash|token|secret|api_?key|salt|session|otp|private_?key|credential|auth|signature|access_?key|cookie)/i;
/** Long random-looking path or query segment (embedded access tokens). */
const TOKENISH = /[A-Za-z0-9_-]{24,}/;

function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const { rows } = loadExport(exportDir);

  const byName = new Map<string, { values: number; shapes: Map<string, number> }>();
  const urls = new Map<string, { values: number; hosts: Set<string>; params: Map<string, number>; tokenishPath: number; tokenishParam: number }>();
  const emailTokens = new Map<string, { values: number; tokenishLocalPart: number }>();
  for (const [e, list] of rows) {
    for (const r of list) {
      walk(r.rec, (v) => {
        if (v.key === null) return;
        const key = `${e}.${v.path}`;
        if (SECRET_NAME.test(v.key) && v.type !== "object" && v.type !== "array") {
          const s = byName.get(key) ?? { values: 0, shapes: new Map() };
          s.values++;
          bump(s.shapes, v.type === "string" ? classifyString(v.value as string) : v.type);
          byName.set(key, s);
        }
        if (v.type === "string") {
          const str = v.value as string;
          const shape = classifyString(str);
          if (shape === "url" && /_url$/.test(v.key)) {
            const u = urls.get(key) ?? { values: 0, hosts: new Set(), params: new Map(), tokenishPath: 0, tokenishParam: 0 };
            u.values++;
            try {
              const url = new URL(str);
              u.hosts.add(url.host);
              if (url.pathname.split("/").some((seg) => TOKENISH.test(seg))) u.tokenishPath++;
              let tp = false;
              for (const [k, val] of url.searchParams) {
                bump(u.params, /^[a-z_][a-z0-9_-]{0,30}$/i.test(k) ? k : "<non-technical name>");
                if (TOKENISH.test(val)) tp = true;
              }
              if (tp) u.tokenishParam++;
            } catch {
              /* counted as value only */
            }
            urls.set(key, u);
          }
          if (shape === "email" && !/_by_email$|^user_email$/.test(v.key)) {
            const t = emailTokens.get(key) ?? { values: 0, tokenishLocalPart: 0 };
            t.values++;
            if (/[A-Za-z0-9]{16,}/.test(str.split("@")[0] ?? "")) t.tokenishLocalPart++;
            emailTokens.set(key, t);
          }
        }
      });
    }
  }

  const tokenUrlFields = [...urls].filter(([, u]) => u.tokenishParam || u.tokenishPath).map(([k]) => k);
  const tokenEmailFields = [...emailTokens].filter(([, t]) => t.tokenishLocalPart).map(([k]) => k);
  const secretFields = [...new Set([...byName.keys(), ...tokenUrlFields, ...tokenEmailFields])].sort();
  writeFileSync(join(REPO_ROOT, "scripts/config/secret-fields.json"), JSON.stringify(secretFields, null, 2) + "\n");

  const md = [
    "# Secrets\n",
    "## By field name\n",
    byName.size ? mdTable(["field", "values", "shapes"], [...byName].map(([k, s]) => [k, s.values, [...s.shapes].map(([a, n]) => `${a} ${n}`).join(", ")])) : "none\n",
    "\n## URL fields\n",
    mdTable(["field", "values", "distinct hosts", "query param names", "token-like path segment", "token-like param value"], [...urls].map(([k, u]) => [k, u.values, u.hosts.size, [...u.params].map(([p, n]) => `${p} ${n}`).join(", "), u.tokenishPath, u.tokenishParam])),
    "\n## Email fields with token-like local part\n",
    mdTable(["field", "values", "token-like local part"], [...emailTokens].map(([k, t]) => [k, t.values, t.tokenishLocalPart])),
    "\n## Excluded from import (scripts/config/secret-fields.json)\n",
    secretFields.map((f) => `- ${f}`).join("\n") + "\n",
  ].join("\n");
  writeReport(buildDir, "secrets", { byName: Object.fromEntries([...byName].map(([k, s]) => [k, { values: s.values, shapes: Object.fromEntries(s.shapes) }])), secretFields }, md);
  console.log(md);
}

if (import.meta.main) main();
