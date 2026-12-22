/**
 * Sortable table (TanStack Table) used for every table in the app. Click a header to sort by that column.
 *
 * - `sortFn: "text"`: natural, case-insensitive and locale-aware (`Ä` next to `A`, `Task 2` before `Task 10`).
 * - `sortFn: "number"`: numeric. Text columns sort ascending first, number and date columns descending first.
 * - Empty values (`undefined`, `null`, `""`, `NaN`) stay at the bottom in both directions. Date accessors should
 *   map unset timestamps (0) with `unsetAsEmpty`.
 * - `meta: { align: "right" }` right-aligns a column (numbers, amounts).
 * - The sort order is part of the URL (`?sort=name`, `?sort=-total` for descending), so sorted views are linkable.
 *   A page with two tables gives each its own parameter (`sortParam`); the route must validate it (see router.tsx).
 *   Without a parameter in the URL the table uses `initialSort`. `SortableTable` is the same table without the URL.
 */
import { createSortedRowModel, rowSortingFeature, tableFeatures, useTable, type ColumnDef, type RowData, type SortFn, type SortingState, type TableFeatures } from "@tanstack/react-table";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";

declare module "@tanstack/react-table" {
  interface ColumnMeta<TFeatures extends TableFeatures, TData extends RowData, TValue> {
    align?: "right";
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const sortText: SortFn<any, any> = (a, b, id) => collator.compare(String(a.getValue(id)), String(b.getValue(id)));
const sortNumber: SortFn<any, any> = (a, b, id) => {
  const x = Number(a.getValue(id));
  const y = Number(b.getValue(id));
  return x < y ? -1 : x > y ? 1 : 0;
};

export const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortText, number: sortNumber },
});
export type Columns<T extends RowData> = ColumnDef<typeof features, T, any>[];

/** Unix-seconds timestamps use 0 for "unset": sort those as empty. */
export const unsetAsEmpty = (s: number | null | undefined) => s || undefined;

const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (typeof v === "number" && Number.isNaN(v));

/** Map empty values to `undefined`, so `sortUndefined: "last"` keeps them at the bottom. */
function emptyLast<T extends RowData>(columns: Columns<T>): Columns<T> {
  return columns.map((c) => {
    const def = c as any;
    const get: ((row: T, index: number) => unknown) | null = def.accessorFn ?? (def.accessorKey !== undefined ? (row: T) => (row as any)[def.accessorKey] : null);
    if (!get) return { ...def, enableSorting: false };
    const { accessorKey: _k, ...rest } = def;
    return { ...rest, id: def.id ?? def.accessorKey, sortUndefined: "last", accessorFn: (row: T, i: number) => {
      const v = get(row, i);
      return isEmpty(v) ? undefined : v;
    } };
  }) as Columns<T>;
}

/**
 * `<column>` (ascending) or `-<column>` (descending); anything else is ignored. Column ids are the header in
 * lowercase words joined by hyphens (`balance-due`, `open-tasks`).
 */
export const SORT_PARAM_RE = /^-?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const parseSortParam = (v: unknown): string | undefined => (typeof v === "string" && v.length <= 40 && SORT_PARAM_RE.test(v) ? v : undefined);
export function sortFromParam(v: unknown): SortingState | null {
  const p = parseSortParam(v);
  return p ? [{ id: p.startsWith("-") ? p.slice(1) : p, desc: p.startsWith("-") }] : null;
}
export function sortToParam(sorting: SortingState): string | undefined {
  const s = sorting[0];
  return s ? `${s.desc ? "-" : ""}${s.id}` : undefined;
}

interface TableProps<T extends RowData> {
  data: T[];
  columns: Columns<T>;
  footer?: ReactNode;
  empty?: string;
}

/** Sortable table whose sort order lives in the URL search parameter `sortParam`. */
export function DataTable<T extends RowData>({ initialSort = [], sortParam = "sort", ...props }: TableProps<T> & { initialSort?: SortingState; sortParam?: string }) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const ids = new Set(props.columns.map((c) => c.id));
  const fromUrl = sortFromParam(search[sortParam]);
  const sorting = fromUrl && ids.has(fromUrl[0]!.id) ? fromUrl : initialSort;
  const setSorting = (next: SortingState) => {
    const value = sortToParam(next);
    void navigate({
      to: ".",
      search: ((s: Record<string, unknown>) => ({ ...s, [sortParam]: value === sortToParam(initialSort) ? undefined : value })) as never,
      replace: true,
      resetScroll: false,
    });
  };
  return <SortableTable {...props} sorting={sorting} onSortingChange={setSorting} />;
}

/** The table itself, with controlled sorting (no router needed). */
export function SortableTable<T extends RowData>({ data, columns, sorting, onSortingChange, footer, empty = "Nothing here." }: TableProps<T> & { sorting: SortingState; onSortingChange?: (s: SortingState) => void }) {
  const cols = useMemo(() => emptyLast(columns), [columns]);
  const table = useTable({
    features,
    columns: cols,
    data,
    state: { sorting },
    enableMultiSort: false,
    onSortingChange: (u) => onSortingChange?.(typeof u === "function" ? u(sorting) : u),
  });
  if (!data.length) return <p className="py-6 text-center text-sm text-slate-400">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id} className="border-b border-slate-200">
              {g.headers.map((h) => {
                const sorted = h.column.getIsSorted();
                const right = h.column.columnDef.meta?.align === "right";
                return (
                  <th
                    key={h.id}
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                    className={`px-3 py-2 text-xs font-semibold tracking-wide whitespace-nowrap text-slate-500 uppercase ${right ? "text-right" : ""}`}
                  >
                    {h.isPlaceholder ? null : h.column.getCanSort() ? (
                      <button
                        type="button"
                        onClick={h.column.getToggleSortingHandler()}
                        title="Sort by this column"
                        className={`inline-flex items-center gap-1 uppercase hover:text-slate-800 ${right ? "flex-row-reverse" : ""}`}
                      >
                        <table.FlexRender header={h} />
                        <span aria-hidden className={sorted ? "text-slate-400" : "invisible"}>{sorted === "desc" ? "▼" : "▲"}</span>
                      </button>
                    ) : (
                      <table.FlexRender header={h} />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100 align-top last:border-0 hover:bg-slate-50">
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className={`px-3 py-2 ${cell.column.columnDef.meta?.align === "right" ? "text-right" : ""}`}>
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot className="border-t-2 border-slate-200 font-medium">{footer}</tfoot>}
      </table>
    </div>
  );
}
