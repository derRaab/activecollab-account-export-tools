/** Choose an export: recently opened exports, plus a folder browser (directories only). */
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type DirListing, type ExportInfo } from "../api";
import { dateTime } from "../format";
import { Centered } from "../components/layout";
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
  /** The export whose import fills the page (set when opening or re-importing, or found running on load). */
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  /** Imports the user left with "Back to the start page": they show as a badge only. */
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  const refresh = useCallback(() => api.exports().then((r) => setExports(r.exports)), []);
  useEffect(() => void refresh(), [refresh]);

  // While an import runs, poll until it's done, then open the export.
  useEffect(() => {
    if (!waitingFor && !exports?.some((e) => e.status === "importing")) return;
    const t = setInterval(() => void refresh(), 1000);
    return () => clearInterval(t);
  }, [exports, waitingFor, refresh]);
  useEffect(() => {
    if (!waitingFor) {
      // An import that is already running (e.g. after a reload) takes over the page too.
      const running = exports?.find((e) => e.status === "importing" && !dismissed.has(e.key));
      if (running) setWaitingFor(running.key);
      return;
    }
    const e = exports?.find((x) => x.key === waitingFor);
    if (e?.status === "ready") void navigate({ to: "/x/$key", params: { key: e.key } });
  }, [exports, waitingFor, dismissed, navigate]);

  /** Show the import of `info` (just started on the server). Its new status goes into the list first, so a stale "ready" can't open the old archive. */
  const showImport = (info: ExportInfo) => {
    setExports((list) => (list?.some((e) => e.key === info.key) ? list.map((e) => (e.key === info.key ? info : e)) : [info, ...(list ?? [])]));
    setWaitingFor(info.key);
  };

  const open = async (dir: string) => {
    setProblem(null);
    try {
      const info = await api.open(dir);
      if (info.status === "ready") return void navigate({ to: "/x/$key", params: { key: info.key } });
      showImport(info);
    } catch (e) {
      setWaitingFor(null);
      setProblem(e instanceof ApiError && e.code === "not-an-export" ? `This folder is not a complete export. Missing: ${(e.data.missing as string[]).join(", ")}` : "The export could not be opened.");
    }
  };
  const act = (p: Promise<unknown>) => p.then(refresh).catch(() => setProblem("That didn't work. Check that the export folder still exists."));
  const reimport = async (key: string) => {
    setProblem(null);
    try {
      showImport(await api.reimport(key));
    } catch {
      setProblem("That didn't work. Check that the export folder still exists.");
    }
  };

  if (waitingFor) {
    const info = exports?.find((e) => e.key === waitingFor) ?? null;
    return (
      <ImportingView
        info={info}
        onBack={() => {
          setDismissed((d) => new Set(d).add(waitingFor));
          setWaitingFor(null);
        }}
        onRetry={info?.dirOk ? () => void open(info.dir) : undefined}
      />
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-slate-900">ActiveCollab archive</h1>
      <p className="mt-2 text-slate-700">
        Browse a complete ActiveCollab account export offline: projects, tasks, discussions, notes, files, time records, expenses, invoices, estimates, people and
        companies, with full-text search.
      </p>
      <p className="mt-1 text-sm text-slate-500">Everything stays on this computer. Exports are opened read-only, and the app makes no requests to the internet.</p>

      {problem && <div className="mt-6 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{problem}</div>}

      {exports !== null && exports.length === 0 && <GettingStarted />}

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
                    <button className={buttonClass} onClick={() => void reimport(e.key)} title="Rebuild the archive database from the export folder">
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

      <FolderBrowser onOpen={(d) => void open(d)} showSample={exports !== null && exports.length === 0} />
    </div>
  );
}

/** `m:ss`, or `h:mm:ss` from one hour. */
export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
};

/** Fills the page while an export is imported; the archive opens by itself when it's done. */
export function ImportingView({ info, onBack, onRetry }: { info: ExportInfo | null; onBack: () => void; onRetry?: () => void }) {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const failed = info?.status === "error";
  const since = info?.importStartedAt ? Date.parse(info.importStartedAt) : mountedAt;
  return (
    <div className="px-6">
      <Centered>
        {failed ? (
          <div role="alert">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-lg font-semibold text-rose-700" aria-hidden>
              !
            </div>
            <h1 className="mt-4 text-xl font-semibold text-slate-900">The import failed</h1>
            <p className="mt-1 truncate font-mono text-xs text-slate-500" title={info.dir}>
              {info.name}
            </p>
            <p className="mt-4 text-sm text-slate-600">
              Run <code>bun run import --export &lt;folder&gt;</code> in a terminal for details. It reports counts and the failed checks, without showing data from the export.
            </p>
            <div className="mt-6 flex justify-center gap-2">
              {onRetry && (
                <button className={primaryButtonClass} onClick={onRetry}>
                  Try again
                </button>
              )}
              <button className={buttonClass} onClick={onBack}>
                Back to the start page
              </button>
            </div>
          </div>
        ) : (
          <div role="status" aria-live="polite">
            <div className="mx-auto h-10 w-10 rounded-full border-4 border-indigo-100 border-t-indigo-600 motion-safe:animate-spin" aria-hidden />
            <h1 className="mt-4 text-xl font-semibold text-slate-900">Importing</h1>
            <p className="mt-1 truncate font-mono text-xs text-slate-500" title={info?.dir}>
              {info?.name ?? "the export"}
            </p>
            <p className="mt-4 text-sm text-slate-600">
              Reading the project archives and building the search database. For a large account this can take a few minutes. The archive opens by itself when it's done.
            </p>
            <p className="mt-4 text-sm text-slate-500 tabular-nums">Running for {elapsed(now - since)}</p>
            <button className={`${buttonClass} mt-6`} onClick={onBack}>
              Back to the start page
            </button>
            <p className="mt-2 text-xs text-slate-400">The import keeps running in the background.</p>
          </div>
        )}
      </Centered>
    </div>
  );
}

/** Shown until the first export has been opened. */
function GettingStarted() {
  const step = (n: number, title: string, body: ReactNode) => (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-700">{n}</span>
      <div>
        <div className="font-medium text-slate-900">{title}</div>
        <div className="text-sm text-slate-600">{body}</div>
      </div>
    </li>
  );
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold text-slate-900">Get started</h2>
      <ol className="mt-4 space-y-4">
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
    </section>
  );
}

/** Ends the folder browser until the first export has been opened. */
function SampleHint({ sampleDir, onOpen }: { sampleDir: string | null; onOpen: (dir: string) => void }) {
  return (
    <div className="mt-4 text-sm text-slate-600">
      {sampleDir ? (
        <span>
          No export at hand? Try the app with the invented sample export.{" "}
          <button className="font-medium text-indigo-700 underline hover:text-indigo-900" onClick={() => onOpen(sampleDir)}>
            Open the sample export
          </button>
        </span>
      ) : (
        <span>
          No export at hand? In the repository, <code>bun run sample</code> creates an invented sample export to try the app with.
        </span>
      )}
    </div>
  );
}

function FolderBrowser({ onOpen, showSample }: { onOpen: (dir: string) => void; showSample: boolean }) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [typed, setTyped] = useState("");
  const [sampleDir, setSampleDir] = useState<string | null>(null);
  const go = useCallback((path?: string) => {
    void api.fs(path).then((l) => {
      setListing(l);
      setTyped(l.path);
      setSampleDir(l.shortcuts.find((s) => s.kind === "sample")?.path ?? null);
    });
  }, []);
  useEffect(() => go(), [go]);

  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold text-slate-900">Open an export folder</h2>
      <Card className="mt-4">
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
                <button className={primaryButtonClass} onClick={() => onOpen(listing.path)}>
                  Open this export
                </button>
              </div>
            ) : listing.error ? (
              <p className="mt-4 text-sm text-rose-700">{listing.error === "not-found" ? "This folder doesn't exist." : "This folder can't be read."}</p>
            ) : (
              <ul className="mt-3 max-h-96 overflow-auto rounded-md border border-slate-200">
                {listing.dirs.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">No subfolders.</li>}
                {listing.dirs.map((d) => (
                  <li key={d.path} className={`flex items-center justify-between border-b border-slate-100 last:border-0 ${d.isExport ? "bg-indigo-50" : ""}`}>
                    <button className={`flex-1 px-3 py-1.5 text-left text-sm ${d.isExport ? "hover:bg-indigo-100" : "hover:bg-slate-50"}`} onClick={() => go(d.path)}>
                      📁 {d.name}
                    </button>
                    {d.isExport && (
                      <button className="mr-2 text-sm font-medium text-indigo-700 hover:underline" onClick={() => onOpen(d.path)}>
                        Open export
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">
              An export folder contains <code>users.json</code>, <code>projects/</code> and <code>upload/</code>. Opening it for the first time reads the project archives and builds
              the archive database. Nothing in the export is written, changed or deleted.
            </p>
          </>
        )}
      </Card>
      {showSample && <SampleHint sampleDir={sampleDir} onOpen={onOpen} />}
    </section>
  );
}
