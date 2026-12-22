import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Write a report (JSON + optional Markdown) to `<buildDir>/reports/`. Content must be value-free. */
export function writeReport(buildDir: string, name: string, data: unknown, markdown?: string): string {
  const dir = join(buildDir, "reports");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(data, null, 2) + "\n");
  if (markdown !== undefined) writeFileSync(join(dir, `${name}.md`), markdown);
  return dir;
}

/** Format a value-free problem location. */
export function where(label: string, path: string, index?: number, type?: string): string {
  return [label, path || "<root>", index !== undefined ? `#${index}` : null, type ? `(${type})` : null].filter(Boolean).join(" ");
}

/** Simple Markdown table. */
export function mdTable(headers: string[], rows: (string | number)[][]): string {
  const esc = (c: string | number) => String(c).replace(/\|/g, "\\|");
  return [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`)].join("\n") + "\n";
}

export function pct(n: number, d: number): string {
  return d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`;
}

/** Increment a counter in a nested map. */
export function bump<K>(m: Map<K, number>, k: K, by = 1): void {
  m.set(k, (m.get(k) ?? 0) + by);
}
