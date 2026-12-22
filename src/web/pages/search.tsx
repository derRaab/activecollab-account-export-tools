import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { TargetLink } from "../components/links";
import { Card, Empty, Highlighted, inputClass, PageHeader } from "../components/ui";

const route = getRouteApi("/x/$key/search");

const TYPES: [string, string][] = [
  ["tasks", "Tasks"],
  ["comments", "Comments"],
  ["discussions", "Discussions"],
  ["notes", "Notes"],
  ["files", "Files"],
  ["projects", "Projects"],
  ["time", "Time & expenses"],
  ["invoices", "Invoices & estimates"],
  ["people", "People & companies"],
];
const ENTITY_LABEL: Record<string, string> = {
  projects: "Project",
  tasks: "Task",
  subtasks: "Subtask",
  task_lists: "Task list",
  comments: "Comment",
  discussions: "Discussion",
  notes: "Note",
  attachments: "Attachment",
  project_files: "File",
  time_records: "Time record",
  expenses: "Expense",
  invoices: "Invoice",
  estimates: "Estimate",
  users: "Person",
  people: "Former user",
  companies: "Company",
};
const PAGE = 50;

export function SearchPage() {
  const { key } = route.useParams();
  const s = route.useSearch();
  const result = route.useLoaderData();
  const navigate = useNavigate({ from: "/x/$key/search" });
  const [q, setQ] = useState(s.q ?? "");
  useEffect(() => setQ(s.q ?? ""), [s.q]);
  const page = s.page ?? 1;
  const all = result ? Object.values(result.counts).reduce((a, b) => a + (b ?? 0), 0) : 0;

  return (
    <div className="max-w-4xl">
      <PageHeader title="Search" />
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void navigate({ search: (x) => ({ ...x, q: q.trim() || undefined, page: undefined }) });
        }}
      >
        <input className={`${inputClass} flex-1`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Words or word beginnings, e.g. “contr draft”" autoFocus aria-label="Search terms" />
        <button className="rounded-md bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500" type="submit">
          Search
        </button>
      </form>
      {s.project && (
        <p className="mb-3 text-sm text-slate-600">
          Limited to one project.{" "}
          <Link to="/x/$key/search" params={{ key }} search={{ ...s, project: undefined, page: undefined }}>
            Search everywhere
          </Link>
        </p>
      )}
      {result && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          <Link to="/x/$key/search" params={{ key }} search={{ ...s, type: undefined, page: undefined }} className={chip(!s.type)}>
            All {all}
          </Link>
          {TYPES.filter(([t]) => result.counts[t as keyof typeof result.counts]).map(([t, label]) => (
            <Link key={t} to="/x/$key/search" params={{ key }} search={{ ...s, type: t, page: undefined }} className={chip(s.type === t)}>
              {label} {result.counts[t as keyof typeof result.counts]}
            </Link>
          ))}
        </div>
      )}
      {!s.q ? (
        <Card>
          <Empty>Search every task, comment, discussion, note, file name, invoice and person in this export. All words must match; each word also matches longer words starting with it. Accents are ignored.</Empty>
        </Card>
      ) : !result || result.hits.length === 0 ? (
        <Card>
          <Empty>No results for “{s.q}”.</Empty>
        </Card>
      ) : (
        <Card>
          <ol className="divide-y divide-slate-100">
            {result.hits.map((h, i) => (
              <li key={`${h.entity}-${h.id}-${i}`} className="py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 uppercase">{ENTITY_LABEL[h.entity] ?? h.entity}</span>
                  {h.target ? (
                    <TargetLink t={h.target} className="font-medium">
                      <Highlighted text={h.title || "(untitled)"} />
                    </TargetLink>
                  ) : (
                    <span className="font-medium">
                      <Highlighted text={h.title} />
                    </span>
                  )}
                  {h.projectId && h.projectName && h.entity !== "projects" && <span className="text-xs text-slate-500">in {h.projectName}</span>}
                </div>
                {h.snippet && (
                  <p className="mt-1 text-sm text-slate-600">
                    <Highlighted text={h.snippet} />
                  </p>
                )}
              </li>
            ))}
          </ol>
          {result.total > PAGE && (
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
              <span className="text-slate-500">
                {(page - 1) * PAGE + 1}–{Math.min(page * PAGE, result.total)} of {result.total}
              </span>
              <span className="flex gap-3">
                {page > 1 && (
                  <Link to="/x/$key/search" params={{ key }} search={{ ...s, page: page - 1 }}>
                    ← Previous
                  </Link>
                )}
                {page * PAGE < result.total && (
                  <Link to="/x/$key/search" params={{ key }} search={{ ...s, page: page + 1 }}>
                    Next →
                  </Link>
                )}
              </span>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

const chip = (active: boolean) =>
  `rounded-full px-3 py-1 text-sm hover:no-underline ${active ? "bg-indigo-600 text-white" : "border border-slate-200 bg-white text-slate-700 hover:border-indigo-300"}`;
