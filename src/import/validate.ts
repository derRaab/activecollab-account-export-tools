/**
 * Small runtime validator. Issues are reported as key paths, kinds and types only, never values.
 * Validation never drops data: callers keep the original record and store the issues.
 */
import { flagKey } from "../lib/classify";
import { TECHNICAL_VALUE } from "../lib/technical";
import { jsonType, type JsonType } from "../lib/walk";

export type Spec =
  | { t: "int" }
  | { t: "num" }
  | { t: "str"; oneOf?: readonly string[] }
  | { t: "bool" }
  | { t: "null" }
  | { t: "any" }
  | { t: "union"; of: Spec[] }
  | { t: "array"; of: Spec }
  | { t: "object"; schema: Schema };
export type Schema = Record<string, Spec>;
/** A schema that names exactly the keys of T (checked with `satisfies`). */
export type SchemaFor<T> = { [K in keyof T]-?: Spec };

export const int: Spec = { t: "int" };
export const num: Spec = { t: "num" };
export const str: Spec = { t: "str" };
export const bool: Spec = { t: "bool" };
export const nul: Spec = { t: "null" };
export const any: Spec = { t: "any" };
export const oneOf = (...values: string[]): Spec => ({ t: "str", oneOf: values });
export const or = (...of: Spec[]): Spec => ({ t: "union", of });
export const nullable = (s: Spec): Spec => or(s, nul);
export const arr = (of: Spec): Spec => ({ t: "array", of });
export const obj = (schema: Schema): Spec => ({ t: "object", schema });

export type IssueKind = "missing-key" | "unexpected-key" | "wrong-type" | "unexpected-value";

export interface Issue {
  path: string;
  kind: IssueKind;
  expected?: string;
  /** JSON type, or for technical string fields the value itself (only if it looks technical). */
  actual?: string;
}

export function describeSpec(s: Spec): string {
  switch (s.t) {
    case "union":
      return s.of.map(describeSpec).join(" | ");
    case "array":
      return `${describeSpec(s.of)}[]`;
    case "object":
      return "object";
    case "str":
      return s.oneOf ? "technical string" : "string";
    default:
      return s.t === "int" ? "integer" : s.t === "num" ? "number" : s.t === "bool" ? "boolean" : s.t;
  }
}

function matches(s: Spec, type: JsonType): boolean {
  switch (s.t) {
    case "any":
      return true;
    case "int":
      return type === "integer";
    case "num":
      return type === "integer" || type === "number";
    case "str":
      return type === "string";
    case "bool":
      return type === "boolean";
    case "null":
      return type === "null";
    case "array":
      return type === "array";
    case "object":
      return type === "object";
    case "union":
      return s.of.some((x) => matches(x, type));
  }
}

/** Mask a key so it can be printed: flagged (data-like) keys become `<flag>`. */
export function safeKey(k: string): string {
  const f = flagKey(k);
  return f.length ? `<${f[0]}>` : k;
}

export function validate(value: unknown, spec: Spec, path = "", out: Issue[] = []): Issue[] {
  const type = jsonType(value);
  if (!matches(spec, type)) {
    out.push({ path: path || "<record>", kind: "wrong-type", expected: describeSpec(spec), actual: type });
    return out;
  }
  // Pick the branch that matched for nested checks.
  const s = spec.t === "union" ? spec.of.find((x) => matches(x, type))! : spec;
  if (s.t === "str" && s.oneOf && !s.oneOf.includes(value as string)) {
    const v = value as string;
    out.push({ path, kind: "unexpected-value", expected: s.oneOf.join("|"), actual: TECHNICAL_VALUE.test(v) ? v : "<non-technical value>" });
  } else if (s.t === "array") {
    // Report each distinct issue once per array, not per element.
    const seen = new Set<string>();
    for (const item of value as unknown[]) {
      for (const i of validate(item, s.of, `${path}[]`)) {
        const k = `${i.path}\t${i.kind}\t${i.actual}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(i);
        }
      }
    }
  } else if (s.t === "object") {
    const rec = value as Record<string, unknown>;
    for (const [k, sub] of Object.entries(s.schema)) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in rec)) out.push({ path: p, kind: "missing-key", expected: describeSpec(sub) });
      else validate(rec[k], sub, p, out);
    }
    for (const k of Object.keys(rec)) if (!(k in s.schema)) out.push({ path: path ? `${path}.${safeKey(k)}` : safeKey(k), kind: "unexpected-key", actual: jsonType(rec[k]) });
  }
  return out;
}
