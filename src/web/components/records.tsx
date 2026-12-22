/** Shared record sections: comments, attachments, time records and expenses. */
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { fileUrl, type Comment, type FileRow, type Tracked } from "../api";
import { BILLABLE, bytes, dateTime, day, hours, money } from "../format";
import { PersonLink, TargetLink } from "./links";
import { DataTable, unsetAsEmpty, type Columns } from "./table";
import { Badge, Card, Empty, Html, useKey } from "./ui";

const IMAGE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
export const isImage = (mime: string) => IMAGE.has(mime.toLowerCase());

function extOf(name: string) {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(name);
  return m ? m[1]!.toUpperCase() : "FILE";
}

export function FileTile({ f }: { f: FileRow }) {
  const key = useKey();
  const to = f.kind === "file" ? ("/x/$key/files/$fileId" as const) : ("/x/$key/attachments/$fileId" as const);
  return (
    <Link to={to} params={{ key, fileId: String(f.id) }} className="group flex w-44 flex-col overflow-hidden rounded-md border border-slate-200 bg-white hover:border-indigo-300 hover:no-underline">
      <div className="flex h-28 items-center justify-center bg-slate-50">
        {f.available && isImage(f.mimeType) ? (
          <img src={fileUrl(key, f.kind, f.id, "inline")} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="rounded bg-slate-200 px-2 py-1 font-mono text-xs font-semibold text-slate-600">{extOf(f.name)}</span>
        )}
      </div>
      <div className="px-2 py-1.5">
        <div className="truncate text-sm text-slate-800 group-hover:text-indigo-700" title={f.name}>
          {f.name}
        </div>
        <div className="text-xs text-slate-500">
          {bytes(f.size)}
          {!f.available && <span className="ml-1 text-rose-600">· missing</span>}
        </div>
      </div>
    </Link>
  );
}

export function FileGrid({ files }: { files: FileRow[] }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-3">
      {files.map((f) => (
        <FileTile key={`${f.kind}-${f.id}`} f={f} />
      ))}
    </div>
  );
}

/** Scroll to and flash the element named by the URL hash (e.g. #comment-12). */
export function useHashTarget() {
  const hash = useLocation({ select: (l) => l.hash });
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(hash.replace(/^#/, ""));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("target-flash");
    void el.offsetWidth;
    el.classList.add("target-flash");
  }, [hash]);
}

export function Comments({ comments }: { comments: Comment[] }) {
  useHashTarget();
  return (
    <Card title={`Comments (${comments.length})`}>
      {comments.length === 0 ? (
        <Empty>No comments.</Empty>
      ) : (
        <ol className="space-y-5">
          {comments.map((c) => (
            <li key={c.id} id={`comment-${c.id}`} className="scroll-mt-24 rounded-md border-l-2 border-slate-200 py-1 pl-4">
              <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium">
                  <PersonLink p={c.created.by} />
                </span>
                <a href={`#comment-${c.id}`} className="text-xs text-slate-500">
                  {dateTime(c.created.on)}
                </a>
              </div>
              <Html html={c.bodyHtml} empty="(empty comment)" />
              {c.attachments.length > 0 && (
                <div className="mt-3">
                  <FileGrid files={c.attachments} />
                </div>
              )}
              {c.reactions.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {c.reactions.map((r) => (
                    <span key={r.type} title={r.people.map((p) => p.name).join(", ")} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs">
                      {r.label} {r.people.length}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const billable = (s: number) => <Badge tone={s === 0 ? "gray" : s === 3 ? "green" : "blue"} title="Assumed meaning: the export doesn't document these values">{BILLABLE[s] ?? `Status ${s}`}</Badge>;

/** Time records or expenses. `money` formats expense values; time values are hours. */
export function TrackedTable({ rows, kind, showParent = true, sortParam }: { rows: Tracked[]; kind: "time" | "expenses"; showParent?: boolean; sortParam?: string }) {
  const cols: Columns<Tracked> = [
    { id: "date", accessorFn: (r) => unsetAsEmpty(r.recordDate), header: "Date", cell: (c) => <span className="whitespace-nowrap">{day(c.row.original.recordDate)}</span>, sortFn: "number" },
    { id: "person", accessorFn: (r) => r.user?.name ?? "", header: "Person", cell: (c) => <PersonLink p={c.row.original.user} />, sortFn: "text" },
    {
      id: kind === "time" ? "hours" : "amount",
      accessorKey: "value",
      header: kind === "time" ? "Hours" : "Amount",
      meta: { align: "right" },
      cell: (c) => <span className="whitespace-nowrap tabular-nums">{kind === "time" ? hours(c.row.original.value) : money(c.row.original.value.toFixed(2))}</span>,
      sortFn: "number",
    },
    { id: "summary", accessorKey: "summary", header: "Summary", cell: (c) => c.row.original.summary || <span className="text-slate-400">—</span>, sortFn: "text" },
    ...(showParent
      ? ([{ id: "task", accessorFn: (r: Tracked) => r.parent?.name ?? "", header: "Task", cell: (c) => (c.row.original.parent ? <TargetLink t={c.row.original.parent} /> : <span className="text-slate-400">Project</span>), sortFn: "text" }] as Columns<Tracked>)
      : []),
    { id: "billable", accessorFn: (r) => BILLABLE[r.billableStatus] ?? `Status ${r.billableStatus}`, header: "Billable", cell: (c) => billable(c.row.original.billableStatus), sortFn: "number" },
  ];
  const total = rows.reduce((a, r) => a + r.value, 0);
  return (
    <DataTable
      data={rows}
      columns={cols}
      initialSort={[{ id: "date", desc: true }]}
      sortParam={sortParam}
      empty={kind === "time" ? "No time records." : "No expenses."}
      footer={
        <tr>
          <td className="px-3 py-2">Total</td>
          <td />
          <td className="px-3 py-2 text-right tabular-nums">{kind === "time" ? hours(Math.round(total * 100) / 100) : money(total.toFixed(2))}</td>
          <td colSpan={showParent ? 3 : 2} />
        </tr>
      }
    />
  );
}
