/** Sorting of the shared table (rendered to a string with a given sort order) and its URL parameter. Invented data only. */
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { SortableTable, sortFromParam, sortToParam, unsetAsEmpty, type Columns } from "../src/web/components/table";

interface Row {
  id: string;
  name?: string | null;
  amount: string;
  on: number;
}
const rows: Row[] = [
  { id: "r1", name: "beta", amount: "10.5", on: 1_600_000_000 },
  { id: "r2", name: "Äpfel", amount: "", on: 0 },
  { id: "r3", name: "Task 10", amount: "2", on: 1_500_000_000 },
  { id: "r4", name: "", amount: "-3", on: 1_700_000_000 },
  { id: "r5", name: "alpha", amount: "100", on: 0 },
  { id: "r6", name: "Task 2", amount: "abc", on: 1_550_000_000 },
  { id: "r7", name: null, amount: "0", on: 1_650_000_000 },
];
const cols: Columns<Row> = [
  { id: "id", accessorKey: "id", header: "Id", cell: (c) => `[${c.row.original.id}]`, sortFn: "text" },
  { id: "name", accessorKey: "name", header: "Name", sortFn: "text" },
  { id: "amount", accessorFn: (r) => Number(r.amount === "" ? NaN : r.amount), header: "Amount", meta: { align: "right" }, sortFn: "number" },
  { id: "on", accessorFn: (r) => unsetAsEmpty(r.on), header: "Date", sortFn: "number" },
  { id: "plain", header: "", cell: () => "x" },
];
const order = (id: string, desc: boolean) => [...renderToString(<SortableTable data={rows} columns={cols} sorting={[{ id, desc }]} />).matchAll(/\[(r\d)\]/g)].map((m) => m[1]);

describe("DataTable sorting", () => {
  test("text: natural, case-insensitive and locale-aware; empty values last in both directions", () => {
    expect(order("name", false)).toEqual(["r5", "r2", "r1", "r6", "r3", "r4", "r7"]);
    expect(order("name", true)).toEqual(["r3", "r6", "r1", "r2", "r5", "r4", "r7"]);
  });
  test("number: numeric, with empty and non-numeric values last", () => {
    expect(order("amount", false)).toEqual(["r4", "r7", "r3", "r1", "r5", "r2", "r6"]);
    expect(order("amount", true)).toEqual(["r5", "r1", "r3", "r7", "r4", "r2", "r6"]);
  });
  test("dates: unset timestamps (0) last", () => {
    expect(order("on", true)).toEqual(["r4", "r7", "r1", "r6", "r3", "r2", "r5"]);
    expect(order("on", false)).toEqual(["r3", "r6", "r1", "r7", "r4", "r2", "r5"]);
  });
  test("headers: sort buttons with aria-sort; columns without a value are not sortable", () => {
    const html = renderToString(<SortableTable data={rows} columns={cols} sorting={[{ id: "amount", desc: true }]} />);
    expect(html.match(/<button/g)?.length).toBe(4);
    expect(html).toContain('aria-sort="descending"');
    expect(html).toMatch(/<th[^>]*text-right[^>]*>/);
  });
  test("URL parameter: `name` ascending, `-name` descending, anything else ignored", () => {
    expect(sortFromParam("name")).toEqual([{ id: "name", desc: false }]);
    expect(sortFromParam("-total")).toEqual([{ id: "total", desc: true }]);
    expect(sortFromParam("-balance-due")).toEqual([{ id: "balance-due", desc: true }]);
    expect(sortFromParam("open-tasks")).toEqual([{ id: "open-tasks", desc: false }]);
    for (const bad of ["", "-", "--x", "a-", "a--b", "Total", "a b", "x;y", "<b>", 5, null, "a".repeat(41)]) expect(sortFromParam(bad)).toBeNull();
    expect(sortToParam([{ id: "on", desc: true }])).toBe("-on");
    expect(sortToParam([])).toBeUndefined();
  });
});
