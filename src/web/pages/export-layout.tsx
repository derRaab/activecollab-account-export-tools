/** Frame of one export: sidebar navigation, global search box, and the not-ready state. */
import { getRouteApi, Link, Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Centered } from "../components/layout";
import { inputClass, primaryButtonClass } from "../components/ui";
import { dateTime } from "../format";

const route = getRouteApi("/x/$key");

const NAV = [
  { to: "/x/$key", label: "Overview", exact: true },
  { to: "/x/$key/projects", label: "Projects" },
  { to: "/x/$key/search", label: "Search" },
  { to: "/x/$key/invoices", label: "Invoices" },
  { to: "/x/$key/estimates", label: "Estimates" },
  { to: "/x/$key/people", label: "People" },
  { to: "/x/$key/companies", label: "Companies" },
  { to: "/x/$key/orphaned-files", label: "Orphaned files" },
] as const;

export function ExportLayout() {
  const { key } = route.useParams();
  const { state } = route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const [q, setQ] = useState("");

  const ready = state.info.status === "ready" || (state.info.status === "error" && state.overview);
  useEffect(() => {
    if (state.info.status !== "importing") return;
    const t = setInterval(() => void router.invalidate(), 1500);
    return () => clearInterval(t);
  }, [state.info.status, router]);

  if (!ready) {
    return (
      <Centered>
        <h1 className="text-xl font-semibold">{state.info.name}</h1>
        <p className="mt-2 text-slate-600">
          {state.info.status === "importing" ? "Importing this export… This page opens it when it's done." : state.info.status === "error" ? "The import failed. Run `bun run import --export <folder>` in a terminal for details." : "This export hasn't been imported yet."}
        </p>
        {state.info.status !== "importing" && state.info.dirOk && (
          <button className={`${primaryButtonClass} mt-4`} onClick={() => void api.open(state.info.dir).then(() => router.invalidate())}>
            Import now
          </button>
        )}
        <p className="mt-4">
          <Link to="/exports">All exports</Link>
        </p>
      </Centered>
    );
  }

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-4">
          <div className="text-xs font-semibold tracking-wide text-slate-400 uppercase">ActiveCollab archive</div>
          <div className="mt-1 truncate font-medium text-slate-900" title={state.info.dir}>
            {state.info.name}
          </div>
          {state.overview && <div className="text-xs text-slate-500">Exported {dateTime(state.overview.exportedAt)}</div>}
          <Link to="/exports" className="mt-1 inline-block text-xs">
            Switch export
          </Link>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 py-3">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              params={{ key }}
              activeOptions={{ exact: "exact" in n, includeSearch: false }}
              className="block rounded-md px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 hover:no-underline"
              activeProps={{ className: "bg-indigo-50 font-medium text-indigo-800" }}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-slate-100 px-4 py-3 text-[11px] leading-snug text-slate-400">Read-only. Nothing leaves this computer.</div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 px-8 py-2.5 backdrop-blur">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) void navigate({ to: "/x/$key/search", params: { key }, search: { q: q.trim() } });
            }}
          >
            <input className={`${inputClass} w-full max-w-xl`} placeholder="Search tasks, comments, discussions, notes, files, invoices, people…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          </form>
        </div>
        <main className="px-8 py-6">
          {state.info.status === "error" && <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">The last import reported a problem. Run `bun run import` for details.</div>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
