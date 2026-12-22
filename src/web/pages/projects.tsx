import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PersonLink } from "../components/links";
import { Badge, Card, Empty, inputClass, LabelChip, PageHeader, Pill, useLookups } from "../components/ui";
import { date } from "../format";

const route = getRouteApi("/x/$key/projects");

export function ProjectsPage() {
  const { key } = route.useParams();
  const search = route.useSearch();
  const rows = route.useLoaderData();
  const lookups = useLookups();
  const navigate = useNavigate({ from: "/x/$key/projects" });
  const [q, setQ] = useState(search.q ?? "");
  const status = search.status ?? "active";

  // Debounced text filter in the URL, so filtered lists are linkable.
  useEffect(() => {
    if ((search.q ?? "") === q) return;
    const t = setTimeout(() => void navigate({ search: (s) => ({ ...s, q: q || undefined }), replace: true }), 250);
    return () => clearTimeout(t);
  }, [q, search.q, navigate]);

  const set = (patch: Partial<typeof search>) => void navigate({ search: (s) => ({ ...s, ...patch }) });
  const name = (list: { id: number; name: string }[] | undefined, id: number) => list?.find((x) => x.id === id)?.name;
  const label = (id: number) => lookups?.projectLabels.find((l) => l.id === id);

  const select = (value: number | undefined, onChange: (v: number | undefined) => void, all: string, options: { id: number; name: string }[] = []) => (
    <select className={inputClass} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}>
      <option value="">{all}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="max-w-6xl">
      <PageHeader title="Projects" meta={`${rows.length} shown`} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input className={`${inputClass} w-64`} placeholder="Filter by name or number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter projects" />
        <div className="flex rounded-lg bg-slate-100 p-0.5">
          <Pill active={status === "active"} onClick={() => set({ status: undefined })}>
            Active
          </Pill>
          <Pill active={status === "completed"} onClick={() => set({ status: "completed" })}>
            Completed
          </Pill>
          <Pill active={status === "all"} onClick={() => set({ status: "all" })}>
            All
          </Pill>
        </div>
        {select(search.company, (company) => set({ company }), "All companies", lookups?.companies)}
        {select(search.category, (category) => set({ category }), "All categories", lookups?.categories)}
        {select(search.label, (label) => set({ label }), "All labels", lookups?.projectLabels)}
      </div>
      <Card>
        {rows.length === 0 ? (
          <Empty>No projects match these filters.</Empty>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <th className="px-2 py-2">Project</th>
                <th className="px-2 py-2">Company</th>
                <th className="px-2 py-2">Category</th>
                <th className="px-2 py-2">Leader</th>
                <th className="px-2 py-2 text-right">Open tasks</th>
                <th className="px-2 py-2">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const l = label(p.labelId);
                return (
                  <tr key={p.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to="/x/$key/projects/$projectId" params={{ key, projectId: String(p.id) }} className="font-medium">
                          {p.name}
                        </Link>
                        <span className="text-xs text-slate-400">#{p.number}</span>
                        {p.completed && <Badge tone="green">Completed</Badge>}
                        {l && <LabelChip name={l.name} color={l.color} />}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-slate-600">
                      {p.companyId ? (
                        <Link to="/x/$key/companies/$companyId" params={{ key, companyId: String(p.companyId) }} className="text-slate-600">
                          {name(lookups?.companies, p.companyId) ?? `#${p.companyId}`}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-2 py-2 text-slate-600">{name(lookups?.categories, p.categoryId) ?? "—"}</td>
                    <td className="px-2 py-2">
                      <PersonLink p={p.leader} />
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {p.openTasks} <span className="text-slate-400">/ {p.tasks}</span>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-slate-600">{date(p.lastActivity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
