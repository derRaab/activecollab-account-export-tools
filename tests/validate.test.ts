import { describe, expect, test } from "bun:test";
import { arr, int, nullable, obj, oneOf, str, validate } from "../src/import/validate";

const spec = obj({ id: int, name: str, parent_type: oneOf("Task", "Note"), tags: arr(int), note: nullable(str) });

describe("validate", () => {
  test("valid record", () => expect(validate({ id: 1, name: "x", parent_type: "Task", tags: [1, 2], note: null }, spec)).toEqual([]));
  test("reports key paths, never values", () => {
    const issues = validate({ id: "7", parent_type: "Jane Doe", tags: [1, "a", "b"], note: null, extra: true, "jane@example.test": 1 }, spec);
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: "id", kind: "wrong-type", expected: "integer", actual: "string" },
        { path: "name", kind: "missing-key", expected: "string" },
        { path: "parent_type", kind: "unexpected-value", expected: "Task|Note", actual: "<non-technical value>" },
        { path: "tags[]", kind: "wrong-type", expected: "integer", actual: "string" },
        { path: "extra", kind: "unexpected-key", actual: "boolean" },
        { path: "<email>", kind: "unexpected-key", actual: "integer" },
      ]),
    );
    expect(issues.filter((i) => i.path === "tags[]")).toHaveLength(1);
    expect(JSON.stringify(issues)).not.toContain("jane");
    expect(JSON.stringify(issues)).not.toContain("Jane");
  });
  test("technical unexpected values are shown", () => {
    expect(validate({ id: 1, name: "x", parent_type: "Project", tags: [], note: "n" }, spec)[0]).toEqual({ path: "parent_type", kind: "unexpected-value", expected: "Task|Note", actual: "Project" });
  });
});
