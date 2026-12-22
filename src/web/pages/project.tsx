import { getRouteApi, Link, Outlet } from "@tanstack/react-router";
import { ByLine, People, PersonLink } from "../components/links";
import { Badge, Card, Fields, Html, LabelChip, PageHeader, RawJson, useLookups } from "../components/ui";
import { dateTime, hours, money } from "../format";

const route = getRouteApi("/x/$key/projects/$projectId");

export function ProjectLayout() {
  const { key, projectId } = route.useParams();
  const p = route.useLoaderData();
  const lookups = useLookups();
  const label = lookups?.projectLabels.find((l) => l.id === p.labelId);
  const company = lookups?.companies.find((c) => c.id === p.companyId);
  const tabs = [
    { to: "/x/$key/projects/$projectId", label: "Overview", exact: true },
    { to: "/x/$key/projects/$projectId/tasks", label: `Tasks (${p.counts.tasks})` },
    { to: "/x/$key/projects/$projectId/discussions", label: `Discussions (${p.counts.discussions})` },
    { to: "/x/$key/projects/$projectId/notes", label: `Notes (${p.counts.notes})` },
    { to: "/x/$key/projects/$projectId/files", label: `Files (${p.counts.files + p.counts.attachments})` },
    { to: "/x/$key/projects/$projectId/time", label: `Time (${p.counts.timeRecords})` },
    { to: "/x/$key/projects/$projectId/expenses", label: `Expenses (${p.counts.expenses})` },
  ] as const;
  return (
    <div className="max-w-6xl">
      <PageHeader
        kicker={
          <Link to="/x/$key/projects" params={{ key }} search={{ status: p.completed ? "completed" : undefined }} className="text-slate-500">
            Projects
          </Link>
        }
        title={p.name}
        meta={
          <>
            <span className="text-slate-400">#{p.number}</span>
            {p.completed ? <Badge tone="green">Completed</Badge> : <Badge tone="blue">Active</Badge>}
            {label && <LabelChip name={label.name} color={label.color} />}
            {company && (
              <Link to="/x/$key/companies/$companyId" params={{ key, companyId: String(company.id) }}>
                {company.name}
              </Link>
            )}
          </>
        }
      />
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            params={{ key, projectId }}
            activeOptions={{ exact: "exact" in t, includeSearch: false }}
            className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-slate-600 hover:text-slate-900 hover:no-underline"
            activeProps={{ className: "border-indigo-600 font-medium text-indigo-800" }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export function ProjectOverview() {
  const { key } = route.useParams();
  const p = route.useLoaderData();
  const lookups = useLookups();
  const category = lookups?.categories.find((c) => c.id === p.categoryId);
  return (
    <>
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Card title="Description">
          <Html html={p.bodyHtml} />
        </Card>
        <div className="space-y-6">
          <Card title="Details">
            <Fields
              items={[
                ["Leader", <PersonLink p={p.leader} />],
                ["Category", category?.name ?? "—"],
                ["Open tasks", `${p.counts.openTasks} of ${p.counts.tasks}`],
                ["Time tracked", hours(Math.round(p.hours * 100) / 100)],
                ["Expenses", money(p.expenseTotal.toFixed(2))],
                ["Created", <ByLine on={dateTime(p.created.on)} by={p.created.by} />],
                ["Updated", <ByLine on={dateTime(p.updated.on)} by={p.updated.by} />],
                ...(p.completed ? ([["Completed", <ByLine on={dateTime(p.completedInfo.on)} by={p.completedInfo.by} />]] as [string, React.ReactNode][]) : []),
                ["Project email", p.email || "—"],
              ]}
            />
          </Card>
          <Card title={`Members (${p.members.length})`}>
            <People list={p.members} />
          </Card>
          {p.invoices.length > 0 && (
            <Card title="Invoices">
              <ul className="space-y-1 text-sm">
                {p.invoices.map((i) => (
                  <li key={i.id} className="flex justify-between">
                    <Link to="/x/$key/invoices/$invoiceId" params={{ key, invoiceId: String(i.id) }}>
                      {i.number}
                    </Link>
                    <span className="tabular-nums">{money(i.total)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      <RawJson raw={p.raw} />
    </>
  );
}
