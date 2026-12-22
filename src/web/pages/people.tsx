import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { CompanyRow, PersonRow } from "../api";
import { ByLine, ProjectLink, TargetLink } from "../components/links";
import { DataTable, type Columns } from "../components/table";
import { Badge, Card, Empty, Fields, inputClass, PageHeader, RawJson, useKey } from "../components/ui";
import { date, dateTime, day, hours, money } from "../format";

const peopleRoute = getRouteApi("/x/$key/people");
const personRoute = getRouteApi("/x/$key/people/$personKey");
const companiesRoute = getRouteApi("/x/$key/companies");
const companyRoute = getRouteApi("/x/$key/companies/$companyId");

export function PeoplePage() {
  const all = peopleRoute.useLoaderData();
  const s = peopleRoute.useSearch();
  const key = useKey();
  const navigate = useNavigate({ from: "/x/$key/people" });
  const q = (s.q ?? "").toLowerCase();
  const rows = all.filter((p) => (s.former ? p.former : true) && (!q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)));
  const cols: Columns<PersonRow> = [
    {
      id: "name",
      accessorKey: "name",
      header: "Name",
      cell: (c) => (
        <span className="flex items-center gap-2">
          <Link to="/x/$key/people/$personKey" params={{ key, personKey: c.row.original.key }} className="font-medium">
            {c.row.original.name || c.row.original.email}
          </Link>
          {c.row.original.former && <Badge title="Deleted user: only the name and email stored on records remain">Former user</Badge>}
          {c.row.original.archived && <Badge>Archived</Badge>}
        </span>
      ),
      sortFn: "text",
    },
    { id: "email", accessorKey: "email", header: "Email", sortFn: "text" },
    { id: "role", accessorFn: (r) => r.type ?? "", header: "Role", sortFn: "text" },
    {
      id: "company",
      accessorFn: (r) => r.company?.name ?? "",
      header: "Company",
      cell: (c) =>
        c.row.original.company ? (
          <Link to="/x/$key/companies/$companyId" params={{ key, companyId: String(c.row.original.company.id) }}>
            {c.row.original.company.name}
          </Link>
        ) : (
          "—"
        ),
      sortFn: "text",
    },
    { id: "references", accessorKey: "refCount", header: "References", meta: { align: "right" }, cell: (c) => <span className="tabular-nums">{c.row.original.refCount}</span>, sortFn: "number" },
  ];
  return (
    <div className="max-w-6xl">
      <PageHeader title="People" meta={`${all.filter((p) => !p.former).length} users, ${all.filter((p) => p.former).length} former users`} />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <input
          className={`${inputClass} w-72`}
          placeholder="Filter by name or email"
          defaultValue={s.q ?? ""}
          onChange={(e) => void navigate({ search: (x) => ({ ...x, q: e.target.value || undefined }), replace: true })}
          aria-label="Filter people"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!s.former} onChange={(e) => void navigate({ search: (x) => ({ ...x, former: e.target.checked || undefined }), replace: true })} />
          Only former users
        </label>
      </div>
      <Card>
        <DataTable data={rows} columns={cols} empty="Nobody matches." />
      </Card>
    </div>
  );
}

export function PersonPage() {
  const p = personRoute.useLoaderData();
  const key = useKey();
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        kicker={
          <Link to="/x/$key/people" params={{ key }} className="text-slate-500">
            People
          </Link>
        }
        title={p.name || p.email}
        meta={
          <>
            {p.former ? <Badge>Former user</Badge> : p.user && <Badge tone="blue">{p.user.type}</Badge>}
            {p.user?.archived && <Badge>Archived</Badge>}
            {p.email && <span>{p.email}</span>}
          </>
        }
      />
      {p.former && (
        <p className="rounded-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          This person's account no longer exists. The export only keeps the name and email that were stored on records ({p.refCount} references).
        </p>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Details">
          <Fields
            items={
              [
                ["Email", p.email || "—"],
                ...(p.user
                  ? [
                      ["Title", p.user.title || "—"],
                      ["Phone", p.user.phone || "—"],
                      ["IM", p.user.imHandle ? `${p.user.imHandle}${p.user.imType ? ` (${p.user.imType})` : ""}` : "—"],
                      ["Created", <ByLine on={dateTime(p.user.created.on)} by={p.user.created.by} />],
                    ]
                  : []),
                ["Company", p.company ? <TargetLink t={{ type: "company", id: p.company.id, name: p.company.name }} /> : "—"],
                ["Time tracked", `${hours(Math.round(p.time.hours * 100) / 100)} in ${p.time.records} records`],
              ] as [string, ReactNode][]
            }
          />
        </Card>
        <Card title={`Projects (${p.projects.length})`}>
          {p.projects.length === 0 ? (
            <Empty>None.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {p.projects.map((x) => (
                <li key={x.id}>
                  <ProjectLink id={x.id} name={x.name} /> {x.completed && <Badge tone="green">Completed</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {p.openTasks.length > 0 && (
        <Card title={`Open tasks assigned (${p.openTasks.length})`}>
          <ul className="divide-y divide-slate-100 text-sm">
            {p.openTasks.map((t) => (
              <li key={t.id} className="flex justify-between gap-3 py-1.5">
                <TargetLink t={{ type: "task", id: t.id, name: t.name }} />
                <span className="text-slate-500">{t.dueOn ? `due ${day(t.dueOn)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Recent activity (created)">
        {p.activity.length === 0 ? (
          <Empty>No tasks, discussions, notes or comments created by this person.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {p.activity.map((a) => (
              <li key={`${a.type}-${a.id}`} className="flex justify-between gap-3 py-1.5">
                <span>
                  <span className="mr-2 text-xs text-slate-500 uppercase">{a.type}</span>
                  {a.target ? <TargetLink t={a.target}>{a.type === "comment" ? `on “${a.target.name}”` : a.target.name}</TargetLink> : "—"}
                </span>
                <span className="whitespace-nowrap text-slate-500">{date(a.on)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {p.user && <RawJson raw={p.raw} />}
    </div>
  );
}

export function CompaniesPage() {
  const rows = companiesRoute.useLoaderData();
  const key = useKey();
  const cols: Columns<CompanyRow> = [
    {
      id: "company",
      accessorKey: "name",
      header: "Company",
      cell: (c) => (
        <span className="flex items-center gap-2">
          <Link to="/x/$key/companies/$companyId" params={{ key, companyId: String(c.row.original.id) }} className="font-medium">
            {c.row.original.name}
          </Link>
          {c.row.original.archived && <Badge>Archived</Badge>}
        </span>
      ),
      sortFn: "text",
    },
    { id: "people", accessorKey: "users", header: "People", meta: { align: "right" }, sortFn: "number" },
    { id: "projects", accessorKey: "projects", header: "Projects", meta: { align: "right" }, sortFn: "number" },
  ];
  return (
    <div className="max-w-4xl">
      <PageHeader title="Companies" meta={`${rows.length} companies`} />
      <Card>
        <DataTable data={rows} columns={cols} empty="No companies." />
      </Card>
    </div>
  );
}

export function CompanyPage() {
  const c = companyRoute.useLoaderData();
  const key = useKey();
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        kicker={
          <Link to="/x/$key/companies" params={{ key }} className="text-slate-500">
            Companies
          </Link>
        }
        title={c.name}
        meta={c.archived && <Badge>Archived</Badge>}
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Details">
          <Fields
            items={[
              ["Address", <span className="whitespace-pre-wrap">{c.address || "—"}</span>],
              ["Phone", c.phone || "—"],
              ["Website", c.homepageUrl || "—"],
              ["Created", <ByLine on={dateTime(c.created.on)} by={c.created.by} />],
            ]}
          />
        </Card>
        <Card title={`People (${c.users.length})`}>
          {c.users.length === 0 ? (
            <Empty>None.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {c.users.map((u) => (
                <li key={u.key}>
                  <TargetLink t={{ type: "person", key: u.key, name: u.name }} />
                  {u.title && <span className="text-slate-500"> · {u.title}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title={`Projects (${c.projects.length})`}>
        {c.projects.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {c.projects.map((p) => (
              <li key={p.id}>
                <ProjectLink id={p.id} name={p.name} /> {p.completed && <Badge tone="green">Completed</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="grid gap-6 md:grid-cols-2">
        <Card title={`Invoices (${c.invoices.length})`}>
          {c.invoices.length === 0 ? (
            <Empty>None with this company name.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {c.invoices.map((i) => (
                <li key={i.id} className="flex justify-between">
                  <TargetLink t={{ type: "invoice", id: i.id, name: i.number }} />
                  <span className="tabular-nums">{money(i.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={`Estimates (${c.estimates.length})`}>
          {c.estimates.length === 0 ? (
            <Empty>None with this company name.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {c.estimates.map((e) => (
                <li key={e.id} className="flex justify-between">
                  <TargetLink t={{ type: "estimate", id: e.id, name: e.name }} />
                  <span className="tabular-nums">{money(e.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <p className="text-xs text-slate-500">Invoices and estimates store only the client's name, so they are matched to this company by name.</p>
      <RawJson raw={c.raw} />
    </div>
  );
}
