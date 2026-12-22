/** Sortable table (TanStack Table) for the larger lists: time records, expenses, invoices, people. */
import { createSortedRowModel, rowSortingFeature, sortFn_alphanumeric, sortFn_basic, sortFn_text, tableFeatures, useTable, type ColumnDef, type RowData, type SortingState } from "@tanstack/react-table";
import { useState, type ReactNode } from "react";

export const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, text: sortFn_text },
});
export type Columns<T extends RowData> = ColumnDef<typeof features, T, any>[];

export function DataTable<T extends RowData>({ data, columns, initialSort = [], footer, empty = "Nothing here." }: { data: T[]; columns: Columns<T>; initialSort?: SortingState; footer?: ReactNode; empty?: string }) {
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const table = useTable({ features, columns, data, state: { sorting }, onSortingChange: setSorting });
  if (!data.length) return <p className="py-6 text-center text-sm text-slate-400">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id} className="border-b border-slate-200">
              {g.headers.map((h) => {
                const sorted = h.column.getIsSorted();
                return (
                  <th key={h.id} className="px-3 py-2 text-xs font-semibold tracking-wide whitespace-nowrap text-slate-500 uppercase">
                    {h.isPlaceholder ? null : h.column.getCanSort() ? (
                      <button type="button" onClick={h.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 uppercase hover:text-slate-800">
                        <table.FlexRender header={h} />
                        <span className="text-slate-400">{sorted === "asc" ? "▲" : sorted === "desc" ? "▼" : ""}</span>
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
                <td key={cell.id} className="px-3 py-2">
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
