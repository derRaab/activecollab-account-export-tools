/**
 * Integrity report: file checks (exists, size, md5, MIME), encoding, HTML usage, dates,
 * trashed records, former users and cross-project links. Counts only.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { looksLikeUnixSeconds } from "../src/lib/classify";
import { buildDirFor, resolveExportDir } from "../src/lib/export-dir";
import { loadExport } from "../src/lib/load";
import { bump, mdTable, writeReport } from "../src/lib/report";
import { listSources, readSourceBytes } from "../src/lib/sources";
import { walk } from "../src/lib/walk";

const MOJIBAKE = /Ã[\u0080-¿]|â€[\u0080-¿‘-„™]|Â[ -¿]/;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const TAG = /<\s*([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=/g;

export function encodingIssues(buf: Uint8Array): { validUtf8: boolean; bom: boolean } {
  let validUtf8 = true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    validUtf8 = false;
  }
  return { validUtf8, bom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf };
}

export function srcKind(v: string): string {
  if (/^data:/i.test(v)) return "data-uri";
  if (/^https?:\/\//i.test(v)) return "absolute-http(s)";
  if (/^\/\//.test(v)) return "protocol-relative";
  if (/^mailto:/i.test(v)) return "mailto";
  if (/^#/.test(v)) return "anchor";
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return "other-scheme";
  return "relative";
}

function main() {
  const exportDir = resolveExportDir();
  const buildDir = buildDirFor(exportDir);
  const { rows } = loadExport(exportDir);

  // Encoding per source file
  const enc = { files: 0, invalidUtf8: [] as string[], bom: [] as string[] };
  const textIssues = new Map<string, { replacementChar: number; mojibake: number; control: number }>();
  for (const s of listSources(exportDir)) {
    enc.files++;
    const e = encodingIssues(readSourceBytes(s));
    if (!e.validUtf8) enc.invalidUtf8.push(s.label);
    if (e.bom) enc.bom.push(s.label);
  }

  // Per-string checks, HTML, dates, trashed
  const html = new Map<string, { values: number; tags: Map<string, number>; attrs: Map<string, number>; srcKinds: Map<string, number>; hrefKinds: Map<string, number> }>();
  const dates = new Map<string, { zero: number; unix: number; min: number; max: number }>();
  const trashed: Record<string, { total: number; trashed: number; completed: number }> = {};
  const bodyEq: Record<string, { both: number; equal: number }> = {};
  for (const [e, list] of rows) {
    for (const r of list) {
      const t = (trashed[e] ??= { total: 0, trashed: 0, completed: 0 });
      t.total++;
      if (r.rec.is_trashed === true) t.trashed++;
      if (r.rec.is_completed === true) t.completed++;
      if (typeof r.rec.body === "string" && typeof r.rec.body_formatted === "string") {
        const b = (bodyEq[e] ??= { both: 0, equal: 0 });
        b.both++;
        if (r.rec.body === r.rec.body_formatted) b.equal++;
      }
      walk(r.rec, (v) => {
        const key = `${e}.${v.path}`;
        if (v.type === "string") {
          const str = v.value as string;
          const ti = textIssues.get(key) ?? { replacementChar: 0, mojibake: 0, control: 0 };
          if (str.includes("�")) ti.replacementChar++;
          if (MOJIBAKE.test(str)) ti.mojibake++;
          if (CONTROL.test(str)) ti.control++;
          if (ti.replacementChar || ti.mojibake || ti.control) textIssues.set(key, ti);
          if (/<\/?[a-z][a-z0-9]*(\s[^>]*)?\/?>/i.test(str)) {
            const h = html.get(key) ?? { values: 0, tags: new Map(), attrs: new Map(), srcKinds: new Map(), hrefKinds: new Map() };
            h.values++;
            for (const m of str.matchAll(TAG)) {
              bump(h.tags, m[1]!.toLowerCase());
              for (const a of m[2]!.matchAll(ATTR)) bump(h.attrs, a[1]!.toLowerCase());
            }
            for (const m of str.matchAll(/\ssrc\s*=\s*["']([^"']*)["']/gi)) bump(h.srcKinds, srcKind(m[1]!));
            for (const m of str.matchAll(/\shref\s*=\s*["']([^"']*)["']/gi)) bump(h.hrefKinds, srcKind(m[1]!));
            html.set(key, h);
          }
        }
        if (v.type === "integer" && /(_on|_date|timestamp)$/.test(v.key ?? "")) {
          const n = v.value as number;
          const d = dates.get(key) ?? { zero: 0, unix: 0, min: Infinity, max: 0 };
          if (n === 0) d.zero++;
          else if (looksLikeUnixSeconds(n)) {
            d.unix++;
            d.min = Math.min(d.min, n);
            d.max = Math.max(d.max, n);
          }
          dates.set(key, d);
        }
      });
    }
  }

  // Files: size, md5, MIME
  const uploadDir = join(exportDir, "upload");
  const fileChecks = { records: 0, missing: 0, sizeMismatch: 0, md5Mismatch: 0, extMimeMismatch: 0, magicMimeMismatch: 0, noExtension: 0 };
  const magicPairs = new Map<string, number>();
  const toCheck: string[] = [];
  const recMime = new Map<string, string>();
  for (const e of ["attachments", "files"]) {
    for (const r of rows.get(e) ?? []) {
      fileChecks.records++;
      const loc = String(r.rec.location ?? "");
      const p = join(uploadDir, loc);
      let st;
      try {
        st = statSync(p);
      } catch {
        fileChecks.missing++;
        continue;
      }
      if (st.size !== r.rec.size) fileChecks.sizeMismatch++;
      const md5 = createHash("md5").update(readFileSync(p)).digest("hex");
      if (md5 !== r.rec.md5) fileChecks.md5Mismatch++;
      const ext = extname(loc).slice(1).toLowerCase();
      if (!ext) fileChecks.noExtension++;
      const nameExt = extname(String(r.rec.name ?? "")).slice(1).toLowerCase();
      if (ext && nameExt && ext !== nameExt && !(ext === "jpeg" && nameExt === "jpg") && !(ext === "tiff" && nameExt === "tif")) fileChecks.extMimeMismatch++;
      toCheck.push(p);
      recMime.set(p, String(r.rec.mime_type ?? ""));
    }
  }
  // `file --mime-type` in batches (prints MIME types only)
  for (let i = 0; i < toCheck.length; i += 200) {
    const batch = toCheck.slice(i, i + 200);
    const out = Bun.spawnSync(["file", "-b", "--mime-type", ...batch], { stdout: "pipe" }).stdout.toString().trim().split("\n");
    batch.forEach((p, j) => {
      const magic = out[j] ?? "";
      const rec = recMime.get(p) ?? "";
      if (magic !== rec) {
        fileChecks.magicMimeMismatch++;
        bump(magicPairs, `${rec} → ${magic}`);
      }
    });
  }

  // Former users: zero *_by_id / user_id with a denormalized email not in users.json
  const known = new Set((rows.get("users") ?? []).map((r) => String(r.rec.email ?? "").toLowerCase()));
  const formerEmails = new Set<string>();
  const knownWithZeroId = new Set<string>();
  for (const list of rows.values())
    for (const r of list)
      for (const [k, v] of Object.entries(r.rec)) {
        const m = /^(.*_by|user)_id$/.exec(k);
        if (!m || v !== 0) continue;
        const email = r.rec[`${m[1]}_email`];
        if (typeof email === "string" && email) (known.has(email.toLowerCase()) ? knownWithZeroId : formerEmails).add(email.toLowerCase());
      }

  // Tasks whose task list lives in another project
  const listProject = new Map((rows.get("task_lists") ?? []).map((r) => [r.rec.id as number, r.rec.project_id as number]));
  const crossTasks = (rows.get("tasks") ?? []).filter((r) => listProject.has(r.rec.task_list_id as number) && listProject.get(r.rec.task_list_id as number) !== r.rec.project_id);
  const cross = { tasks: crossTasks.length, distinctTaskLists: new Set(crossTasks.map((r) => r.rec.task_list_id)).size, distinctProjects: new Set(crossTasks.map((r) => r.rec.project_id)).size };

  const year = (n: number) => (n === Infinity || n === 0 ? "" : new Date(n * 1000).getUTCFullYear());
  const top = (m: Map<string, number>, n = 40) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `${k} ${c}`).join(", ");
  const data = {
    encoding: enc,
    textIssues: Object.fromEntries(textIssues),
    html: Object.fromEntries([...html].map(([k, h]) => [k, { values: h.values, tags: Object.fromEntries(h.tags), attrs: Object.fromEntries(h.attrs), srcKinds: Object.fromEntries(h.srcKinds), hrefKinds: Object.fromEntries(h.hrefKinds) }])),
    bodyEqualsBodyFormatted: bodyEq,
    dates: Object.fromEntries(dates),
    trashedAndCompleted: trashed,
    files: { ...fileChecks, magicMimePairs: Object.fromEntries(magicPairs) },
    formerUsers: { distinctEmails: formerEmails.size, knownUsersReferencedWithZeroId: knownWithZeroId.size },
    tasksWithTaskListInOtherProject: cross,
  };
  const md = [
    "# Integrity\n",
    "## Encoding\n",
    `${enc.files} JSON files; invalid UTF-8: ${enc.invalidUtf8.length ? enc.invalidUtf8.join(", ") : "none"}; BOM: ${enc.bom.length ? enc.bom.join(", ") : "none"}.\n`,
    textIssues.size ? mdTable(["path", "U+FFFD", "mojibake", "control chars"], [...textIssues].map(([k, t]) => [k, t.replacementChar, t.mojibake, t.control])) : "No U+FFFD, mojibake or control characters in strings.\n",
    "\n## HTML fields\n",
    mdTable(["path", "values with HTML", "tags", "attributes", "src kinds", "href kinds"], [...html].map(([k, h]) => [k, h.values, top(h.tags), top(h.attrs), top(h.srcKinds), top(h.hrefKinds)])),
    "\nbody === body_formatted: " + Object.entries(bodyEq).map(([e, b]) => `${e} ${b.equal}/${b.both}`).join(", ") + "\n",
    "\n## Date fields (integer)\n",
    mdTable(["path", "zero (unset)", "unix seconds", "year range"], [...dates].map(([k, d]) => [k, d.zero, d.unix, d.unix ? `${year(d.min)}–${year(d.max)}` : ""])),
    "\nString date fields (invoices): see structure report (iso-date / iso-datetime).\n",
    "\n## Trashed / completed records\n",
    mdTable(["entity", "total", "is_trashed", "is_completed"], Object.entries(trashed).map(([e, t]) => [e, t.total, t.trashed, t.completed])),
    "\n## Files\n",
    mdTable(["check", "count"], Object.entries(fileChecks).map(([k, v]) => [k, v])),
    magicPairs.size ? "\nRecord MIME → detected MIME (mismatches):\n\n" + mdTable(["pair", "count"], [...magicPairs].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v])) : "",
    "\n## People\n",
    `Distinct emails referenced with user id 0 and not in users.json (former users): ${formerEmails.size}. Known users referenced with id 0: ${knownWithZeroId.size}.\n`,
    "\n## Cross-project links\n",
    `Tasks whose task_list_id belongs to another project: ${cross.tasks} (task lists: ${cross.distinctTaskLists}, projects: ${cross.distinctProjects}).\n`,
  ].join("\n");
  writeReport(buildDir, "integrity", data, md);
  console.log(md);
}

if (import.meta.main) main();
