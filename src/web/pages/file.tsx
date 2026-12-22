/** Preview of an attachment or project file. Images inline, PDFs and plain text in a frame, everything else as download. */
import { Link, useLoaderData, useParams } from "@tanstack/react-router";
import { fileUrl } from "../api";
import { ByLine, TargetLink } from "../components/links";
import { isImage } from "../components/records";
import { Badge, Card, Empty, Fields, PageHeader, primaryButtonClass, RawJson } from "../components/ui";
import { bytes, dateTime } from "../format";

export function FilePage() {
  const { key } = useParams({ strict: false }) as { key: string };
  const f = useLoaderData({ strict: false }) as import("../api").FileDetail;
  const mime = f.mimeType.toLowerCase();
  const preview = !f.available ? null : isImage(mime) ? "image" : mime === "application/pdf" ? "pdf" : mime === "text/plain" ? "text" : null;
  return (
    <div className="max-w-6xl">
      <PageHeader
        kicker={
          <span className="flex items-center gap-1">
            <Link to="/x/$key/projects/$projectId/files" params={{ key, projectId: String(f.project.id) }} className="text-slate-500">
              {f.project.name} › Files
            </Link>
          </span>
        }
        title={f.name}
        meta={
          <>
            <Badge>{f.kind === "file" ? "Project file" : "Attachment"}</Badge>
            <span>{bytes(f.size)}</span>
            <span className="font-mono text-xs">{f.mimeType}</span>
            {!f.available && <Badge tone="red">File missing from the export</Badge>}
          </>
        }
        actions={
          f.available && (
            <a className={`${primaryButtonClass} hover:no-underline`} href={fileUrl(key, f.kind, f.id, "download")} download>
              Download
            </a>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Card title="Preview">
          {preview === "image" && <img src={fileUrl(key, f.kind, f.id, "inline")} alt={f.name} className="mx-auto max-h-[70vh] max-w-full rounded border border-slate-200" />}
          {(preview === "pdf" || preview === "text") && <iframe title={f.name} src={fileUrl(key, f.kind, f.id, "view")} className="h-[70vh] w-full rounded border border-slate-200 bg-white" />}
          {preview === null && <Empty>{f.available ? "No preview for this file type. Download it to open it." : "The file is not in the export."}</Empty>}
        </Card>
        <Card title="Details">
          <Fields
            items={[
              ["Attached to", f.parent ? <TargetLink t={f.parent}>{f.parent.name}{f.parent.commentId ? " (comment)" : ""}</TargetLink> : f.kind === "file" ? "Project files" : "—"],
              ["Uploaded", <ByLine on={dateTime(f.created.on)} by={f.created.by} />],
              ["Size", bytes(f.size)],
              ["Type", f.mimeType],
              ["MD5", <span className="font-mono text-xs break-all">{f.md5}</span>],
            ]}
          />
        </Card>
      </div>
      <RawJson raw={f.raw} />
    </div>
  );
}
