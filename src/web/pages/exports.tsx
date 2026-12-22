/** Choose an export: recently opened exports, plus a folder browser (directories only). */
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type DirListing, type ExportInfo } from "../api";
import { dateTime } from "../format";
import { Badge, buttonClass, Card, inputClass, primaryButtonClass } from "../components/ui";

const STATUS: Record<ExportInfo["status"], { label: string; tone: "green" | "amber" | "red" | "gray" | "blue" }> = {
  ready: { label: "Ready", tone: "green" },
  importing: { label: "Importing…", tone: "blue" },
  error: { label: "Import failed", tone: "red" },
  "not-imported": { label: "Not imported", tone: "gray" },
  outdated: { label: "Needs re-import", tone: "amber" },
};

export function ExportsPage() {
  const navigate = useNavigate();
  const [exports, setExports] = useState<ExportInfo[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [sampleDir, setSampleDir] = useState<string | null>(null);

  const refresh = useCallback(() => api.exports().then((r) => setExports(r.exports)), []);
  useEffect(() => void refresh(), [refresh]);

  // While an import runs, poll until it's done, then open the export.
  useEffect(() => {
    if (!exports?.some((e) => e.status === "importing")) return;
    const t = setInterval(() => void refresh(), 1000);
    return () => clearInterval(t);
  }, [exports, refresh]);
  useEffect(() => {
    const e = exports?.find((x) => x.key === waitingFor);
    if (e?.status === "ready") void navigate({ to: "/x/$key", params: { key: e.key } });
    if (e?.status === "error") setWaitingFor(null);
  }, [exports, waitingFor, navigate]);

  const open = async (dir: string) => {
    setProblem(null);
    try {
      const info = await api.open(dir);
      if (info.status === "ready") return void navigate({ to: "/x/$key", params: { key: info.key } });
      setWaitingFor(info.key);
      await refresh();
    } catch (e) {
      setProblem(e instanceof ApiError && e.code === "not-an-export" ? `This folder is not a complete export. Missing: ${(e.data.missing as string[]).join(", ")}` : "The export could not be opened.");
    }
  };
  const act = (p: Promise<unknown>) => p.then(refresh).catch(() => setProblem("That didn't work. Check that the export folder still exists."));

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-slate-900">ActiveCollab archive</h1>
      <p className="mt-2 text-slate-700">
        Browse a complete ActiveCollab account export offline: projects, tasks, discussions, notes, files, time records, expenses, invoices, estimates, people and
        companies, with full-text search.
      </p>
      <p className="mt-1 text-sm text-slate-500">Everything stays on this computer. Exports are opened read-only, and the app makes no requests to the internet.</p>

      {problem && <div className="mt-6 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{problem}</div>}
      {waitingFor && (
        <div className="mt-6 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900" role="status">
          <strong>Importing {exports?.find((e) => e.key === waitingFor)?.name ?? "the export"}…</strong> The first import unzips the project archives and builds a search
          database. For a large account this can take a few minutes. The archive opens by itself when it's done.
        </div>
      )}

      {exports !== null && exports.length === 0 && <GettingStarted sampleDir={sampleDir} onOpen={(d) => void open(d)} busy={waitingFor !== null} />}

      <Card title="Recent exports" className={`mt-6 ${exports !== null && exports.length === 0 ? "hidden" : ""}`}>
        {exports === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {exports.map((e) => (
              <li key={e.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {e.status === "ready" ? (
                      <Link to="/x/$key" params={{ key: e.key }} className="font-medium">
                        {e.name}
                      </Link>
                    ) : (
                      <span className="font-medium">{e.name}</span>
                    )}
                    <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
                    {!e.dirOk && <Badge tone="amber">Folder missing</Badge>}
                  </div>
                  <div className="truncate font-mono text-xs text-slate-500" title={e.dir}>
                    {e.dir}
                  </div>
                  <div className="text-xs text-slate-500">
                    {e.exportedAt ? `Exported ${dateTime(e.exportedAt)} · ` : ""}
                    {e.importedAt ? `imported ${dateTime(Date.parse(e.importedAt) / 1000)}` : ""}
                  </div>
                </div>
                <div className="flex gap-2">
                  {e.status !== "ready" && e.status !== "importing" && e.dirOk && (
                    <button className={primaryButtonClass} onClick={() => void open(e.dir)}>
                      Import and open
                    </button>
                  )}
                  {e.status === "ready" && e.dirOk && (
                    <button className={buttonClass} onClick={() => act(api.reimport(e.key))} title="Rebuild the archive database from the export folder">
                      Re-import
                    </button>
                  )}
                  <button className={buttonClass} onClick={() => act(api.forget(e.key))} title="Remove from this list (keeps all files)">
                    Forget
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <FolderBrowser onOpen={open} busy={waitingFor !== null} onSample={setSampleDir} />
    </div>
  );
}

/** Shown until the first export has been opened. */
function GettingStarted({ sampleDir, onOpen, busy }: { sampleDir: string | null; onOpen: (dir: string) => void; busy: boolean }) {
  const step = (n: number, title: string, body: ReactNode) => (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">{n}</span>
      <div>
        <div className="font-medium text-slate-900">{title}</div>
        <div className="text-sm text-slate-600">{body}</div>
      </div>
    </li>
  );
  return (
    <Card title="Get started" className="mt-6">
      <ol className="space-y-4">
        {step(1, "Get your account export", "The export of your ActiveCollab account. If it came as a ZIP file, unpack it first.")}
        {step(
          2,
          "Find its folder below",
          <>
            An export folder contains <code>users.json</code>, <code>projects/</code> and <code>upload/</code>. Folders that look like an export get an{" "}
            <strong>Open export</strong> link.
          </>,
        )}
        {step(3, "Open it", "The first time, the app imports the export into a local search database. After that, it opens instantly and is listed here.")}
      </ol>
      <div className="mt-5 border-t border-slate-100 pt-4 text-sm text-slate-600">
        {sampleDir ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>No export at hand? Try the app with the invented sample export.</span>
            <button className={buttonClass} disabled={busy} onClick={() => onOpen(sampleDir)}>
              Open the sample export
            </button>
          </div>
        ) : (
          <span>
            No export at hand? In the repository, <code>bun run sample</code> creates an invented sample export to try the app with.
          </span>
        )}
      </div>
    </Card>
  );
}

function FolderBrowser({ onOpen, busy, onSample }: { onOpen: (dir: string) => void; busy: boolean; onSample: (dir: string | null) => void }) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [typed, setTyped] = useState("");
  const go = useCallback((path?: string) => {
    void api.fs(path).then((l) => {
      setListing(l);
      setTyped(l.path);
      onSample(l.shortcuts.find((s) => s.kind === "sample")?.path ?? null);
    });
  }, [onSample]);
  useEffect(() => go(), [go]);

  return (
    <Card title="Open an export folder" className="mt-6">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(typed);
        }}
      >
        <input className={`${inputClass} flex-1 font-mono`} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Folder path" spellCheck={false} />
        <button className={buttonClass} type="submit">
          Go
        </button>
      </form>
      {listing && (
        <>
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {listing.parent && (
              <button className={buttonClass} onClick={() => go(listing.parent!)}>
                ↑ Up
              </button>
            )}
            {listing.shortcuts.map((s) => (
              <button key={s.path} className={buttonClass} onClick={() => go(s.path)}>
                {s.label}
              </button>
            ))}
          </div>
          {listing.isExport ? (
            <div className="mt-4 flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3">
              <span className="text-sm text-emerald-800">This folder is an ActiveCollab export.</span>
              <button className={primaryButtonClass} disabled={busy} onClick={() => onOpen(listing.path)}>
                {busy ? "Importing…" : "Open this export"}
              </button>
            </div>
          ) : listing.error ? (
            <p className="mt-4 text-sm text-rose-700">{listing.error === "not-found" ? "This folder doesn't exist." : "This folder can't be read."}</p>
          ) : (
            <ul className="mt-3 max-h-96 overflow-auto rounded-md border border-slate-200">
              {listing.dirs.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">No subfolders.</li>}
              {listing.dirs.map((d) => (
                <li key={d.path} className="flex items-center justify-between border-b border-slate-100 last:border-0">
                  <button className="flex-1 px-3 py-1.5 text-left text-sm hover:bg-slate-50" onClick={() => go(d.path)}>
                    📁 {d.name}
                  </button>
                  {d.isExport && (
                    <button className="mr-2 text-sm font-medium text-indigo-700 hover:underline" disabled={busy} onClick={() => onOpen(d.path)}>
                      Open export
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-slate-500">
            An export folder contains <code>users.json</code>, <code>projects/</code> and <code>upload/</code>. Opening it for the first time unzips the project archives next to
            themselves and builds the archive database. Nothing in the export is changed or deleted.
          </p>
        </>
      )}
    </Card>
  );
}
