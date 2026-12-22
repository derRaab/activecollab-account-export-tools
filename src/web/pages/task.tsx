import { getRouteApi, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ByLine, People, PersonLink } from "../components/links";
import { Comments, FileGrid, TrackedTable } from "../components/records";
import { Badge, Card, Empty, Fields, Html, LabelChip, PageHeader, RawJson } from "../components/ui";
import { dateTime, day, hours } from "../format";

const route = getRouteApi("/x/$key/tasks/$taskId");

export function TaskPage() {
  const { key } = route.useParams();
  const t = route.useLoaderData();
  const est = Number(t.estimate);
  return (
    <div className="max-w-6xl">
      <PageHeader
        kicker={
          <span className="flex flex-wrap items-center gap-1">
            <Link to="/x/$key/projects/$projectId" params={{ key, projectId: String(t.project.id) }} className="text-slate-500">
              {t.project.name}
            </Link>
            <span>›</span>
            <Link to="/x/$key/projects/$projectId/tasks" params={{ key, projectId: String(t.project.id) }} hash={t.list ? `list-${t.list.id}` : undefined} search={{ completed: t.completed || undefined }} className="text-slate-500">
              {t.list?.name ?? "Tasks"}
            </Link>
          </span>
        }
        title={t.name}
        meta={
          <>
            <span className="text-slate-400">Task #{t.number}</span>
            {t.completed ? <Badge tone="green">Completed</Badge> : <Badge tone="blue">Open</Badge>}
            {t.important && <Badge tone="red">Important</Badge>}
            {t.hiddenFromClients && <Badge>Hidden from clients</Badge>}
            {t.labels.map((l) => (
              <LabelChip key={l.id} name={l.name} color={l.color} />
            ))}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
          <Card title="Description">
            <Html html={t.bodyHtml} />
          </Card>
          {t.subtasks.length > 0 && (
            <Card title={`Subtasks (${t.subtasks.filter((s) => s.completed).length}/${t.subtasks.length})`}>
              <ul className="space-y-1.5">
                {t.subtasks.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className={s.completed ? "text-emerald-600" : "text-slate-400"}>{s.completed ? "☑" : "☐"}</span>
                    <span className={`flex-1 ${s.completed ? "text-slate-500 line-through decoration-slate-300" : ""}`}>{s.body}</span>
                    {s.assignee && <PersonLink p={s.assignee} />}
                    {s.dueOn > 0 && <span className="text-xs text-slate-500">due {day(s.dueOn)}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {t.attachments.length > 0 && (
            <Card title={`Attachments (${t.attachments.length})`}>
              <FileGrid files={t.attachments} />
            </Card>
          )}
          <Comments comments={t.comments} />
          {(t.timeRecords.length > 0 || t.expenses.length > 0) && (
            <>
              <Card title={`Time records (${t.timeRecords.length})`}>
                <TrackedTable rows={t.timeRecords} kind="time" showParent={false} sortParam="sortTime" />
              </Card>
              {t.expenses.length > 0 && (
                <Card title={`Expenses (${t.expenses.length})`}>
                  <TrackedTable rows={t.expenses} kind="expenses" showParent={false} sortParam="sortExpenses" />
                </Card>
              )}
            </>
          )}
        </div>
        <div className="space-y-6">
          <Card title="Details">
            <Fields
              items={
                [
                  ["Assignees", <People list={t.assignees} />],
                  ["Start", day(t.startOn)],
                  ["Due", day(t.dueOn)],
                  ["Estimate", est > 0 ? hours(est) : "—"],
                  ...(t.estimates.length ? [["Per assignee", <EstimateList items={t.estimates} />]] : []),
                  ["Created", <ByLine on={dateTime(t.created.on)} by={t.created.by} />],
                  ["Updated", dateTime(t.updatedOn)],
                  ...(t.completed ? [["Completed", <ByLine on={dateTime(t.completedInfo.on)} by={t.completedInfo.by} />]] : []),
                  ...(t.list?.foreignProject
                    ? [["Task list", <span className="text-amber-800">Belongs to project “{t.list.foreignProject.name ?? `#${t.list.foreignProject.id}`}” (task was probably moved)</span>]]
                    : []),
                ] as [string, ReactNode][]
              }
            />
          </Card>
          {t.comments.length === 0 && t.attachments.length === 0 && t.subtasks.length === 0 && !t.bodyHtml && (
            <Card>
              <Empty>No further content in this task.</Empty>
            </Card>
          )}
        </div>
      </div>
      <RawJson raw={t.raw} />
    </div>
  );
}

function EstimateList({ items }: { items: { user: Parameters<typeof PersonLink>[0]["p"]; hours: number }[] }) {
  return (
    <ul>
      {items.map((e, i) => (
        <li key={i}>
          <PersonLink p={e.user} /> · {hours(e.hours)}
        </li>
      ))}
    </ul>
  );
}
