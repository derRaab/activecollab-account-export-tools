import { listSources, readSource, recordsOf } from "./sources";

export interface Row {
  rec: Record<string, unknown>;
  /** Project id of the zip the record came from (project sources only). */
  zipProjectId?: number;
  label: string;
  index: number;
}

export interface Loaded {
  rows: Map<string, Row[]>;
  /** Root values that are not objects (e.g. files_index strings), per entity. */
  values: Map<string, unknown[]>;
  inner: { projectId: number; userId: number; memberId: number }[];
}

/** Load every record of an export, grouped by entity. */
export function loadExport(exportDir: string): Loaded {
  const rows = new Map<string, Row[]>();
  const values = new Map<string, unknown[]>();
  const inner = new Map<number, { projectId: number; userId: number; memberId: number }>();
  for (const s of listSources(exportDir)) {
    const recs = recordsOf(readSource(s));
    if (s.inner && s.projectId !== undefined) inner.set(s.projectId, { projectId: s.projectId, userId: s.inner.userId, memberId: s.inner.memberId });
    recs.forEach((r, index) => {
      if (r !== null && typeof r === "object" && !Array.isArray(r)) {
        const l = rows.get(s.entity) ?? [];
        l.push({ rec: r as Record<string, unknown>, zipProjectId: s.projectId, label: s.label, index });
        rows.set(s.entity, l);
      } else {
        const l = values.get(s.entity) ?? [];
        l.push(r);
        values.set(s.entity, l);
      }
    });
  }
  return { rows, values, inner: [...inner.values()] };
}
