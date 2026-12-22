export type JsonType = "null" | "boolean" | "integer" | "number" | "string" | "array" | "object";

export function jsonType(v: unknown): JsonType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  switch (typeof v) {
    case "boolean":
      return "boolean";
    case "number":
      return Number.isInteger(v) ? "integer" : "number";
    case "string":
      return "string";
    default:
      return "object";
  }
}

export interface Visit {
  /** Key path in `a.b[].c` notation. Map-like keys can be replaced via `keyMask`. */
  path: string;
  key: string | null;
  parentPath: string;
  type: JsonType;
  /** The value itself, for in-process classification. NEVER print it. */
  value: unknown;
}

export interface WalkOptions {
  /** Return a placeholder (e.g. `<id>`) to mask a key in the path, or null to keep it. */
  keyMask?: (key: string, parentPath: string) => string | null;
}

/** Depth-first walk over a JSON value, visiting every node (root included, path ""). */
export function walk(value: unknown, visit: (v: Visit) => void, opts: WalkOptions = {}, path = "", key: string | null = null, parentPath = ""): void {
  const type = jsonType(value);
  visit({ path, key, parentPath, type, value });
  if (type === "array") {
    for (const item of value as unknown[]) walk(item, visit, opts, `${path}[]`, null, path);
  } else if (type === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const segment = opts.keyMask?.(k, path) ?? k;
      walk(v, visit, opts, path ? `${path}.${segment}` : segment, k, path);
    }
  }
}
