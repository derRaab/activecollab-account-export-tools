import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import type { TaskRow } from "../api";
import { People } from "../components/links";
import { useHashTarget } from "../components/records";
import { Badge, Card, Empty, LabelChip, useKey, useLookups } from "../components/ui";
import { day } from "../format";

const route = getRouteApi("/x/$key/projects/$projectId/tasks");

export function ProjectTasksPage() {
  const { lists } = route.useLoaderData();
  const { completed } = route.useSearch();
  const navigate = useNavigate({ from: "/x/$key/projects/$projectId/tasks" });
  useHashTarget();
  const total = lists.reduce((a, l) => a + l.tasks.length, 0);
  const done = lists.reduce((a, l) => a + l.tasks.filter((t) => t.completed).length, 0);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-600">
          {total - done} open, {done} completed
        </p>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={!!completed} onChange={(e) => void navigate({ search: { completed: e.target.checked || undefined }, replace: true })} />
          Show completed tasks
        </label>
      </div>
      {total === 0 && (
        <Card>
          <Empty>This project has no tasks.</Empty>
        </Card>
      )}
      {lists.map((l) => {
        const tasks = completed ? l.tasks : l.tasks.filter((t) => !t.completed);
        if (!l.tasks.length && !completed) return null;
        return (
          <section key={l.id} id={`list-${l.id}`} className="scroll-mt-24 rounded-lg border border-slate-200 bg-white shadow-sm">
            <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">
              <h2 className="font-semibold text-slate-800">{l.id === 0 ? "Without task list" : l.name}</h2>
              <span className="text-xs text-slate-400">{l.tasks.length}</span>
              {l.completed && <Badge tone="green">List completed</Badge>}
              {l.foreignProject && (
                <Badge tone="amber" title="These tasks were probably moved here from another project; their list stayed there.">
                  List from project “{l.foreignProject.name ?? `#${l.foreignProject.id}`}”
                </Badge>
              )}
            </header>
            {tasks.length === 0 ? (
              <p className="px-4 py-3 text-sm text-slate-400">{l.tasks.length ? `${l.tasks.length} done, none open.` : "This list is empty."}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <TaskLine key={t.id} t={t} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function TaskLine({ t }: { t: TaskRow }) {
  const key = useKey();
  const lookups = useLookups();
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-slate-50">
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${t.completed ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300"}`}>{t.completed ? "✓" : ""}</span>
      <span className="text-xs text-slate-400 tabular-nums">#{t.number}</span>
      <Link to="/x/$key/tasks/$taskId" params={{ key, taskId: String(t.id) }} className={`min-w-0 flex-1 ${t.completed ? "text-slate-500 line-through decoration-slate-300" : "text-slate-900"}`}>
        {t.name}
      </Link>
      {t.important && <Badge tone="red">Important</Badge>}
      {t.labelIds.map((id) => {
        const l = lookups?.taskLabels.find((x) => x.id === id);
        return l ? <LabelChip key={id} name={l.name} color={l.color} /> : null;
      })}
      <span className="flex items-center gap-3 text-xs text-slate-500">
        {t.assignees.length > 0 && <People list={t.assignees} />}
        {t.dueOn > 0 && <span title="Due">Due {day(t.dueOn)}</span>}
        {t.subtasks > 0 && (
          <span title="Subtasks">
            ☑ {t.subtasksDone}/{t.subtasks}
          </span>
        )}
        {t.comments > 0 && <span title="Comments">💬 {t.comments}</span>}
        {t.attachments > 0 && <span title="Attachments">📎 {t.attachments}</span>}
      </span>
    </li>
  );
}
