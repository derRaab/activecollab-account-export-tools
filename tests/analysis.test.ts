import { describe, expect, test } from "bun:test";
import { analyseKeys, scanTypes } from "../scripts/03-key-check";
import { analyseEntity } from "../scripts/04-structure";
import { PARENT_TYPES, targetOf } from "../scripts/05-relations";
import { encodingIssues, srcKind } from "../scripts/06-integrity";
import { SECRET_NAME } from "../scripts/07-secrets";
import { applyMapPaths, pascal } from "../scripts/02-quicktype";

describe("key check", () => {
  test("clean records produce no findings", () => {
    expect(analyseKeys("tasks", [{ id: 1, name: "Paint the fence", label_ids: [3] }])).toEqual([]);
  });
  test("data used as keys is flagged with masked paths", () => {
    const f = analyseKeys("users", [{ by_email: { "jane@example.com": { id: 1 } }, byName: {} }]);
    expect(f.some((x) => x.flag === "email" && x.parentPath === "by_email")).toBe(true);
    expect(f.some((x) => x.flag === "uppercase")).toBe(true); // byName
    expect(JSON.stringify(f)).not.toContain("jane");
  });
  test("map-like objects", () => {
    const records = Array.from({ length: 40 }, (_, i) => ({ m: { [`k_${i}`]: i } }));
    expect(analyseKeys("x", records).some((f) => f.flag === "map-like" && f.parentPath === "m")).toBe(true);
  });
  test("type scan flags literal types and quoted props, not normal types", () => {
    expect(scanTypes("a.ts", "export interface A {\n    id:   number;\n    name: null | string;\n}")).toEqual([]);
    const issues = scanTypes("a.ts", 'export interface A {\n    "Jane Doe": string;\n    kind: "secret";\n}').map((f) => f.issue);
    expect(issues).toContain("quoted-property");
    expect(issues).toContain("string-literal-type");
  });
});

describe("structure", () => {
  test("presence, nulls, mixed types, zeros and technical values", () => {
    const s = analyseEntity([[{ a: 1, t: "Task", n: null, v: 1.5 }, { a: 0, t: "Note", v: 2 }]]);
    expect(s.records).toBe(2);
    expect(s.paths.a!.zeros).toBe(1);
    expect(s.paths.n!.present).toBe(1);
    expect(s.paths.n!.nulls).toBe(1);
    expect(s.paths.v!.types).toEqual({ number: 1, integer: 1 });
    expect(s.paths.t).toBeDefined();
  });
  test("distinct values only for technical keys", () => {
    const s = analyseEntity([[{ type: "Task", name: "Paint the fence" }]]);
    expect(s.paths.type!.distinct).toEqual({ Task: 1 });
    expect(s.paths.name!.distinct).toBeUndefined();
    expect(analyseEntity([[{ type: "Jane Doe" }]]).paths.type!.distinct).toBe("non-technical-values");
  });
});

describe("relations", () => {
  test("field targets", () => {
    expect(targetOf("tasks", "created_by_id")).toBe("users");
    expect(targetOf("project", "assignee_ids")).toBe("assignees");
    expect(targetOf("tasks", "assignee_ids")).toBe("users");
    expect(targetOf("project", "category_id")).toBe("project_categories");
    expect(targetOf("expenses", "category_id")).toBeNull();
    expect(targetOf("tasks", "whatever")).toBeUndefined();
    expect(PARENT_TYPES.Task).toBe("tasks");
  });
});

describe("integrity helpers", () => {
  test("encoding", () => {
    expect(encodingIssues(new TextEncoder().encode("Grüße"))).toEqual({ validUtf8: true, bom: false });
    expect(encodingIssues(new Uint8Array([0xff, 0xfe]))).toEqual({ validUtf8: false, bom: false });
    expect(encodingIssues(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).bom).toBe(true);
  });
  test("src kinds", () => {
    expect(srcKind("https://example.test/x.png")).toBe("absolute-http(s)");
    expect(srcKind("data:image/png;base64,AAAA")).toBe("data-uri");
    expect(srcKind("/images/x.png")).toBe("relative");
    expect(srcKind("javascript:alert(1)")).toBe("other-scheme");
  });
  test("secret field names", () => {
    expect(SECRET_NAME.test("hash")).toBe(true);
    expect(SECRET_NAME.test("api_token")).toBe(true);
    expect(SECRET_NAME.test("name")).toBe(false);
  });
});

describe("quicktype helpers", () => {
  test("map paths become arrays", () => {
    expect(applyMapPaths({ byId: { "1": { x: 1 }, "2": { x: 2 } } }, new Set(["byId"]))).toEqual({ byId: [{ x: 1 }, { x: 2 }] });
  });
  test("pascal", () => expect(pascal("time_records")).toBe("TimeRecords"));
});
