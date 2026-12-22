import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { ParentLink, PersonRef, SearchHit } from "../api";
import { useKey } from "./ui";

/** A person: links to the people page. Former users (deleted accounts) are marked. */
export function PersonLink({ p, plain }: { p: PersonRef | null | undefined; plain?: boolean }) {
  const key = useKey();
  if (!p) return <span className="text-slate-400">—</span>;
  const label = (
    <>
      {p.name || p.email}
      {p.former && <span className="ml-1 rounded bg-slate-100 px-1 text-[11px] font-normal text-slate-500 not-italic">former</span>}
    </>
  );
  if (!p.key || plain) return <span title={p.email}>{label}</span>;
  return (
    <Link to="/x/$key/people/$personKey" params={{ key, personKey: p.key }} title={p.email} className={p.former ? "text-slate-600 italic" : ""}>
      {label}
    </Link>
  );
}

export function People({ list }: { list: (PersonRef | null)[] }) {
  const items = list.filter((p): p is PersonRef => !!p);
  if (!items.length) return <span className="text-slate-400">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-2 gap-y-1">
      {items.map((p, i) => (
        <span key={p.key ?? i}>
          <PersonLink p={p} />
          {i < items.length - 1 && ","}
        </span>
      ))}
    </span>
  );
}

export function ByLine({ on, by, verb = "" }: { on: string; by: PersonRef | null; verb?: string }) {
  return (
    <span>
      {verb && `${verb} `}
      {on}
      {by && (
        <>
          {" by "}
          <PersonLink p={by} />
        </>
      )}
    </span>
  );
}

export type Target = ParentLink | NonNullable<SearchHit["target"]>;

/** Link to any record: tasks, discussions, notes, projects, files, invoices, estimates, companies, people, task lists. */
export function TargetLink({ t, children, className }: { t: Target; children?: ReactNode; className?: string }) {
  const key = useKey();
  const label = children ?? t.name;
  const hash = t.commentId ? `comment-${t.commentId}` : undefined;
  switch (t.type) {
    case "task":
      return (
        <Link to="/x/$key/tasks/$taskId" params={{ key, taskId: String(t.id) }} hash={hash} className={className}>
          {label}
        </Link>
      );
    case "discussion":
      return (
        <Link to="/x/$key/discussions/$discussionId" params={{ key, discussionId: String(t.id) }} hash={hash} className={className}>
          {label}
        </Link>
      );
    case "note":
      return (
        <Link to="/x/$key/notes/$noteId" params={{ key, noteId: String(t.id) }} hash={hash} className={className}>
          {label}
        </Link>
      );
    case "project":
      return (
        <Link to="/x/$key/projects/$projectId" params={{ key, projectId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "task_list":
      return (
        <Link to="/x/$key/projects/$projectId/tasks" params={{ key, projectId: String(t.projectId) }} hash={`list-${t.id}`} search={{ completed: true }} className={className}>
          {label}
        </Link>
      );
    case "attachment":
      return (
        <Link to="/x/$key/attachments/$fileId" params={{ key, fileId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "file":
      return (
        <Link to="/x/$key/files/$fileId" params={{ key, fileId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "invoice":
      return (
        <Link to="/x/$key/invoices/$invoiceId" params={{ key, invoiceId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "estimate":
      return (
        <Link to="/x/$key/estimates/$estimateId" params={{ key, estimateId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "company":
      return (
        <Link to="/x/$key/companies/$companyId" params={{ key, companyId: String(t.id) }} className={className}>
          {label}
        </Link>
      );
    case "person":
      return (
        <Link to="/x/$key/people/$personKey" params={{ key, personKey: t.key }} className={className}>
          {label}
        </Link>
      );
  }
}

export function ProjectLink({ id, name }: { id: number; name: string | null }) {
  return <TargetLink t={{ type: "project", id, name: name ?? `Project #${id}` }} />;
}
