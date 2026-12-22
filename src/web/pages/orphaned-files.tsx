/** Uploads that no attachment or project file points to. They have no name or declared type, only their content. */
import { getRouteApi } from "@tanstack/react-router";
import { orphanUrl, type OrphanedFile } from "../api";
import { isImage } from "../components/records";
import { DataTable, type Columns } from "../components/table";
import { Badge, Card, PageHeader, useKey } from "../components/ui";
import { bytes, plural } from "../format";

const route = getRouteApi("/x/$key/orphaned-files");

const TYPE_LABELS: Record<string, string> = {
  "image/png": "PNG image",
  "image/jpeg": "JPEG image",
  "image/gif": "GIF image",
  "image/webp": "WebP image",
  "application/pdf": "PDF",
  "application/zip": "ZIP (or Office document)",
  "text/plain": "Text",
  "application/octet-stream": "Unknown",
};
const typeLabel = (f: OrphanedFile) => (f.available ? (TYPE_LABELS[f.type] ?? f.type) : "");
const shortName = (name: string) => name.replace(/^([0-9a-f]{8})[0-9a-f]{112}([0-9a-f]{8})/, "$1…$2");

export function OrphanedFilesPage() {
  const rows = route.useLoaderData();
  const key = useKey();
  const cols: Columns<OrphanedFile> = [
    {
      id: "preview",
      header: "Preview",
      cell: (c) => {
        const f = c.row.original;
        return f.available && isImage(f.type) ? (
          <a href={orphanUrl(key, f.path, "view")} target="_blank" rel="noreferrer">
            <img src={orphanUrl(key, f.path, "view")} alt="" loading="lazy" className="h-12 w-16 rounded border border-slate-200 object-cover" />
          </a>
        ) : null;
      },
    },
    {
      id: "file",
      accessorKey: "path",
      header: "File",
      cell: (c) => {
        const f = c.row.original;
        return (
          <span className="font-mono text-xs" title={f.path}>
            {f.month}/{shortName(f.name)}
          </span>
        );
      },
      sortFn: "text",
    },
    { id: "type", accessorFn: typeLabel, header: "Type", sortFn: "text" },
    { id: "size", accessorFn: (f) => (f.onDisk ? f.size : undefined), header: "Size", cell: (c) => (c.row.original.onDisk ? bytes(c.row.original.size) : ""), meta: { align: "right" }, sortFn: "number" },
    {
      id: "status",
      accessorFn: (f) => (!f.onDisk ? "missing" : f.inIndex ? "in-index" : "not-in-index"),
      header: "Status",
      cell: (c) => {
        const f = c.row.original;
        if (!f.onDisk) return <Badge tone="red" title="Listed in files_index.json, but the file is not in upload/">Missing from upload/</Badge>;
        return f.inIndex ? <Badge>In files_index.json</Badge> : <Badge tone="amber" title="The file is in upload/ but not listed in files_index.json">Not in files_index.json</Badge>;
      },
      sortFn: "text",
    },
    {
      id: "actions",
      header: "",
      cell: (c) => {
        const f = c.row.original;
        if (!f.available) return null;
        return (
          <span className="flex gap-3 whitespace-nowrap">
            {(isImage(f.type) || f.type === "application/pdf" || f.type === "text/plain") && (
              <a href={orphanUrl(key, f.path, "view")} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
            <a href={orphanUrl(key, f.path, "download")} download>
              Download
            </a>
          </span>
        );
      },
    },
  ];
  return (
    <div className="max-w-5xl">
      <PageHeader title="Orphaned files" meta={plural(rows.length, "file")} />
      <p className="-mt-2 mb-4 max-w-3xl text-sm text-slate-600">
        Uploads that no attachment or project file in the export points to, for example from deleted items. The export keeps no name or type for them, so the type is
        detected from the file's content.
      </p>
      <Card>
        <DataTable data={rows} columns={cols} initialSort={[{ id: "file", desc: false }]} empty="No orphaned files." />
      </Card>
    </div>
  );
}
