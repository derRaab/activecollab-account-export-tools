/** Project tabs: discussions, notes, files, time records, expenses. */
import { getRouteApi, Link } from "@tanstack/react-router";
import { fileUrl, type FileRow } from "../api";
import { PersonLink, TargetLink } from "../components/links";
import { FileGrid, TrackedTable } from "../components/records";
import { DataTable, unsetAsEmpty, type Columns } from "../components/table";
import { Badge, Card, Empty, useKey } from "../components/ui";
import { bytes, date, dateTime } from "../format";

const discussionsRoute = getRouteApi("/x/$key/projects/$projectId/discussions");
const notesRoute = getRouteApi("/x/$key/projects/$projectId/notes");
const filesRoute = getRouteApi("/x/$key/projects/$projectId/files");
const timeRoute = getRouteApi("/x/$key/projects/$projectId/time");
const expensesRoute = getRouteApi("/x/$key/projects/$projectId/expenses");

export function ProjectDiscussionsPage() {
  const rows = discussionsRoute.useLoaderData();
  const key = useKey();
  return (
    <Card>
      {rows.length === 0 ? (
        <Empty>No discussions.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((d) => (
            <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <Link to="/x/$key/discussions/$discussionId" params={{ key, discussionId: String(d.id) }} className="font-medium">
                  {d.name}
                </Link>
                {d.archived && <Badge>Archived</Badge>}
                <div className="text-xs text-slate-500">
                  Started {date(d.created.on)} by <PersonLink p={d.created.by} />
                </div>
              </div>
              <div className="text-xs text-slate-500">
                💬 {d.comments} · last activity {date(d.lastActivity)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ProjectNotesPage() {
  const { notebooks, notes } = notesRoute.useLoaderData();
  const key = useKey();
  const groups = [{ id: 0, name: "Notes" }, ...notebooks].map((nb) => ({ ...nb, notes: notes.filter((n) => n.notebookId === nb.id) })).filter((g) => g.notes.length || g.id !== 0);
  if (!notes.length && !notebooks.length)
    return (
      <Card>
        <Empty>No notes.</Empty>
      </Card>
    );
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <Card key={g.id} title={g.id === 0 ? "Without notebook" : `📓 ${g.name}`}>
          {g.notes.length === 0 ? (
            <Empty>Empty notebook.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {g.notes.map((n) => (
                <li key={n.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <Link to="/x/$key/notes/$noteId" params={{ key, noteId: String(n.id) }} className="font-medium">
                    {n.name}
                  </Link>
                  <span className="text-xs text-slate-500">
                    <PersonLink p={n.created.by} /> · updated {date(n.updatedOn)} {n.comments > 0 && `· 💬 ${n.comments}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}

export function ProjectFilesPage() {
  const { files, attachments } = filesRoute.useLoaderData();
  const key = useKey();
  const cols: Columns<FileRow> = [
    {
      id: "name",
      accessorKey: "name",
      header: "Name",
      cell: (c) => <TargetLink t={{ type: "attachment", id: c.row.original.id, name: c.row.original.name }} />,
      sortFn: "text",
    },
    { id: "attached-to", accessorFn: (r) => r.parent?.name ?? "", header: "Attached to", cell: (c) => (c.row.original.parent ? <TargetLink t={c.row.original.parent} /> : "—"), sortFn: "text" },
    { id: "uploaded-by", accessorFn: (r) => r.created.by?.name ?? "", header: "Uploaded by", cell: (c) => <PersonLink p={c.row.original.created.by} />, sortFn: "text" },
    { id: "date", accessorFn: (r) => unsetAsEmpty(r.created.on), header: "Date", cell: (c) => <span className="whitespace-nowrap">{dateTime(c.row.original.created.on)}</span>, sortFn: "number" },
    { id: "size", accessorKey: "size", header: "Size", meta: { align: "right" }, cell: (c) => <span className="whitespace-nowrap tabular-nums">{bytes(c.row.original.size)}</span>, sortFn: "number" },
    {
      id: "file",
      accessorFn: (r) => (r.available ? "Download" : "missing"),
      header: "File",
      sortFn: "text",
      cell: (c) =>
        c.row.original.available ? (
          <a href={fileUrl(key, "attachment", c.row.original.id, "download")} download>
            Download
          </a>
        ) : (
          <span className="text-rose-600">missing</span>
        ),
    },
  ];
  return (
    <div className="space-y-6">
      <Card title={`Project files (${files.length})`}>{files.length ? <FileGrid files={files} /> : <Empty>No files in the project's Files section.</Empty>}</Card>
      <Card title={`Attachments of tasks and comments (${attachments.length})`}>
        <DataTable data={attachments} columns={cols} initialSort={[{ id: "date", desc: true }]} empty="No attachments." />
      </Card>
    </div>
  );
}

export function ProjectTimePage() {
  return (
    <Card>
      <TrackedTable rows={timeRoute.useLoaderData()} kind="time" />
    </Card>
  );
}

export function ProjectExpensesPage() {
  return (
    <Card>
      <TrackedTable rows={expensesRoute.useLoaderData()} kind="expenses" />
    </Card>
  );
}
