import { getRouteApi, Link } from "@tanstack/react-router";
import { ByLine, People } from "../components/links";
import { Comments } from "../components/records";
import { Badge, Card, Html, PageHeader, RawJson, useKey } from "../components/ui";
import { dateTime } from "../format";

const discussionRoute = getRouteApi("/x/$key/discussions/$discussionId");
const noteRoute = getRouteApi("/x/$key/notes/$noteId");

function Crumb({ project, section }: { project: { id: number; name: string }; section: "discussions" | "notes" }) {
  const key = useKey();
  return (
    <span className="flex items-center gap-1">
      <Link to="/x/$key/projects/$projectId" params={{ key, projectId: String(project.id) }} className="text-slate-500">
        {project.name}
      </Link>
      <span>›</span>
      <Link to={section === "discussions" ? "/x/$key/projects/$projectId/discussions" : "/x/$key/projects/$projectId/notes"} params={{ key, projectId: String(project.id) }} className="text-slate-500">
        {section === "discussions" ? "Discussions" : "Notes"}
      </Link>
    </span>
  );
}

export function DiscussionPage() {
  const d = discussionRoute.useLoaderData();
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        kicker={<Crumb project={d.project} section="discussions" />}
        title={d.name}
        meta={
          <>
            <ByLine verb="Started" on={dateTime(d.created.on)} by={d.created.by} />
            {d.archived && <Badge>Archived</Badge>}
            {d.hiddenFromClients && <Badge>Hidden from clients</Badge>}
          </>
        }
      />
      <Card>
        <Html html={d.bodyHtml} empty="No text." />
      </Card>
      <Comments comments={d.comments} />
      <RawJson raw={d.raw} />
    </div>
  );
}

export function NotePage() {
  const n = noteRoute.useLoaderData();
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        kicker={<Crumb project={n.project} section="notes" />}
        title={n.name}
        meta={
          <>
            {n.notebook && <Badge tone="violet">📓 {n.notebook.name}</Badge>}
            <ByLine verb="Created" on={dateTime(n.created.on)} by={n.created.by} />
            <span>· updated {dateTime(n.updatedOn)}</span>
            {n.hiddenFromClients && <Badge>Hidden from clients</Badge>}
          </>
        }
      />
      <Card>
        <Html html={n.bodyHtml} empty="Empty note." />
      </Card>
      {n.contributors.length > 0 && (
        <p className="text-sm text-slate-600">
          Contributors: <People list={n.contributors} />
        </p>
      )}
      <Comments comments={n.comments} />
      <RawJson raw={n.raw} />
    </div>
  );
}
