import { getRouteApi, Link } from "@tanstack/react-router";
import { Card, Fields, PageHeader } from "../components/ui";
import { dateTime } from "../format";

const route = getRouteApi("/x/$key");

export function OverviewPage() {
  const { key } = route.useParams();
  const { state } = route.useLoaderData();
  const o = state.overview!;
  const c = o.counts;
  const tiles = [
    { label: "Projects", n: c.projects, to: "/x/$key/projects" as const },
    { label: "Invoices", n: c.invoices, to: "/x/$key/invoices" as const },
    { label: "Estimates", n: c.estimates, to: "/x/$key/estimates" as const },
    { label: "People", n: c.people, to: "/x/$key/people" as const },
    { label: "Companies", n: c.companies, to: "/x/$key/companies" as const },
  ];
  return (
    <div className="max-w-5xl">
      <PageHeader title={state.info.name} kicker="Export overview" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} params={{ key }} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300 hover:no-underline">
            <div className="text-2xl font-semibold text-slate-900 tabular-nums">{t.n.toLocaleString()}</div>
            <div className="text-sm text-slate-500">{t.label}</div>
          </Link>
        ))}
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <Card title="Contents">
          <Fields
            items={[
              ["Tasks", c.tasks.toLocaleString()],
              ["Discussions", c.discussions.toLocaleString()],
              ["Notes", c.notes.toLocaleString()],
              ["Comments", c.comments.toLocaleString()],
              ["Attachments", c.attachments.toLocaleString()],
              ["Project files", c.files.toLocaleString()],
              ["Time records", c.timeRecords.toLocaleString()],
              ["Expenses", c.expenses.toLocaleString()],
              [
                "Orphaned files",
                <Link to="/x/$key/orphaned-files" params={{ key }}>
                  {c.orphanedFiles.toLocaleString()}
                </Link>,
              ],
            ]}
          />
        </Card>
        <Card title="Export">
          <Fields
            items={[
              ["Folder", <span className="font-mono text-xs break-all">{o.exportDir}</span>],
              ["Exported", dateTime(o.exportedAt)],
              ["Imported", dateTime(Date.parse(o.importedAt) / 1000)],
              ["Export format", o.routineVersion || "—"],
              ["Import issues", c.importIssues === 0 ? "None" : `${c.importIssues} distinct (see bun run import)`],
              ["Rejected records", String(c.rejected)],
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
