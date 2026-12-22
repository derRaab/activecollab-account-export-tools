/**
 * Route tree. Every record has a stable URL under its export: /x/<exportKey>/…
 * Pages read params and loader data through getRouteApi(<route id>), so they don't import this file.
 */
import { createRootRoute, createRoute, createRouter, notFound, redirect } from "@tanstack/react-router";
import { api, ApiError } from "./api";
import { parseSortParam } from "./components/table";
import { RootLayout, NotFoundPage, ErrorPage } from "./components/layout";
import { ExportLayout } from "./pages/export-layout";
import { ExportsPage } from "./pages/exports";
import { OverviewPage } from "./pages/overview";
import { ProjectsPage } from "./pages/projects";
import { ProjectLayout, ProjectOverview } from "./pages/project";
import { ProjectTasksPage } from "./pages/project-tasks";
import { ProjectDiscussionsPage, ProjectNotesPage, ProjectFilesPage, ProjectTimePage, ProjectExpensesPage } from "./pages/project-sections";
import { TaskPage } from "./pages/task";
import { DiscussionPage, NotePage } from "./pages/discussion-note";
import { FilePage } from "./pages/file";
import { SearchPage } from "./pages/search";
import { InvoicesPage, InvoicePage, EstimatesPage, EstimatePage } from "./pages/invoices";
import { PeoplePage, PersonPage, CompaniesPage, CompanyPage } from "./pages/people";
import { OrphanedFilesPage } from "./pages/orphaned-files";

const num = (s: string) => {
  if (!/^\d+$/.test(s)) throw notFound();
  return Number(s);
};
/** Loader wrapper: 404 from the API becomes the not-found page. */
async function load<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) throw notFound();
    throw e;
  }
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFoundPage, errorComponent: ErrorPage });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async () => {
    const r = await api.exports();
    const active = r.exports.find((e) => e.key === r.active && e.status === "ready");
    throw active ? redirect({ to: "/x/$key", params: { key: active.key } }) : redirect({ to: "/exports" });
  },
});

const exportsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/exports", component: ExportsPage });

const xRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/x/$key",
  // Sort order of the page's table (components/table.tsx), valid on every page of an export.
  validateSearch: (s: Record<string, unknown>): { sort?: string } => ({ sort: parseSortParam(s.sort) }),
  loader: async ({ params }) => {
    const state = await load(api.state(params.key));
    const lookups = state.info.status === "ready" || state.overview ? await api.lookups(params.key).catch(() => null) : null;
    return { state, lookups };
  },
  component: ExportLayout,
});

const overviewRoute = createRoute({ getParentRoute: () => xRoute, path: "/", component: OverviewPage });

export interface ProjectSearch {
  q?: string;
  status?: "active" | "completed" | "all";
  category?: number;
  label?: number;
  company?: number;
}
const projectsRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "projects",
  validateSearch: (s: Record<string, unknown>): ProjectSearch => ({
    q: str(s.q),
    status: s.status === "completed" || s.status === "all" ? s.status : undefined,
    category: int(s.category),
    label: int(s.label),
    company: int(s.company),
  }),
  loaderDeps: ({ search: { sort: _sort, ...filters } }) => filters,
  loader: ({ params, deps }) => load(api.projects(params.key, { ...deps, status: deps.status ?? "active" })),
  component: ProjectsPage,
});

const projectRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "projects/$projectId",
  loader: ({ params }) => load(api.project(params.key, num(params.projectId))),
  component: ProjectLayout,
});
const projectIndexRoute = createRoute({ getParentRoute: () => projectRoute, path: "/", component: ProjectOverview });
const projectTasksRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "tasks",
  validateSearch: (s: Record<string, unknown>): { completed?: boolean } => ({ completed: s.completed === true || s.completed === "true" ? true : undefined }),
  loader: ({ params }) => load(api.projectTasks(params.key, num(params.projectId))),
  component: ProjectTasksPage,
});
const projectDiscussionsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "discussions",
  loader: ({ params }) => load(api.projectDiscussions(params.key, num(params.projectId))),
  component: ProjectDiscussionsPage,
});
const projectNotesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "notes",
  loader: ({ params }) => load(api.projectNotes(params.key, num(params.projectId))),
  component: ProjectNotesPage,
});
const projectFilesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "files",
  loader: ({ params }) => load(api.projectFiles(params.key, num(params.projectId))),
  component: ProjectFilesPage,
});
const projectTimeRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "time",
  loader: ({ params }) => load(api.projectTime(params.key, num(params.projectId))),
  component: ProjectTimePage,
});
const projectExpensesRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "expenses",
  loader: ({ params }) => load(api.projectExpenses(params.key, num(params.projectId))),
  component: ProjectExpensesPage,
});

const taskRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "tasks/$taskId",
  // The task page has two tables, each with its own sort parameter.
  validateSearch: (s: Record<string, unknown>): { sortTime?: string; sortExpenses?: string } => ({ sortTime: parseSortParam(s.sortTime), sortExpenses: parseSortParam(s.sortExpenses) }),
  loader: ({ params }) => load(api.task(params.key, num(params.taskId))), component: TaskPage });
const discussionRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "discussions/$discussionId",
  loader: ({ params }) => load(api.discussion(params.key, num(params.discussionId))),
  component: DiscussionPage,
});
const noteRoute = createRoute({ getParentRoute: () => xRoute, path: "notes/$noteId", loader: ({ params }) => load(api.note(params.key, num(params.noteId))), component: NotePage });
const attachmentRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "attachments/$fileId",
  loader: ({ params }) => load(api.file(params.key, "attachments", num(params.fileId))),
  component: FilePage,
});
const fileRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "files/$fileId",
  loader: ({ params }) => load(api.file(params.key, "files", num(params.fileId))),
  component: FilePage,
});

export interface SearchSearch {
  q?: string;
  type?: string;
  project?: number;
  page?: number;
}
const searchRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "search",
  validateSearch: (s: Record<string, unknown>): SearchSearch => ({ q: str(s.q), type: str(s.type), project: int(s.project), page: int(s.page) }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) =>
    deps.q ? load(api.search(params.key, { q: deps.q, type: deps.type, project: deps.project, offset: ((deps.page ?? 1) - 1) * 50 })) : Promise.resolve(null),
  component: SearchPage,
});

const invoicesRoute = createRoute({ getParentRoute: () => xRoute, path: "invoices", loader: ({ params }) => load(api.invoices(params.key)), component: InvoicesPage });
const invoiceRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "invoices/$invoiceId",
  loader: ({ params }) => load(api.invoice(params.key, num(params.invoiceId))),
  component: InvoicePage,
});
const estimatesRoute = createRoute({ getParentRoute: () => xRoute, path: "estimates", loader: ({ params }) => load(api.estimates(params.key)), component: EstimatesPage });
const estimateRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "estimates/$estimateId",
  loader: ({ params }) => load(api.estimate(params.key, num(params.estimateId))),
  component: EstimatePage,
});
const peopleRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "people",
  validateSearch: (s: Record<string, unknown>): { q?: string; former?: boolean } => ({ q: str(s.q), former: s.former === true || s.former === "true" ? true : undefined }),
  loader: ({ params }) => load(api.people(params.key)),
  component: PeoplePage,
});
const personRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "people/$personKey",
  loader: ({ params }) => load(api.person(params.key, params.personKey)),
  component: PersonPage,
});
const companiesRoute = createRoute({ getParentRoute: () => xRoute, path: "companies", loader: ({ params }) => load(api.companies(params.key)), component: CompaniesPage });
const companyRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "companies/$companyId",
  loader: ({ params }) => load(api.company(params.key, num(params.companyId))),
  component: CompanyPage,
});
const orphanedFilesRoute = createRoute({
  getParentRoute: () => xRoute,
  path: "orphaned-files",
  loader: ({ params }) => load(api.orphanedFiles(params.key)),
  component: OrphanedFilesPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  exportsRoute,
  xRoute.addChildren([
    overviewRoute,
    projectsRoute,
    projectRoute.addChildren([projectIndexRoute, projectTasksRoute, projectDiscussionsRoute, projectNotesRoute, projectFilesRoute, projectTimeRoute, projectExpensesRoute]),
    taskRoute,
    discussionRoute,
    noteRoute,
    attachmentRoute,
    fileRoute,
    searchRoute,
    invoicesRoute,
    invoiceRoute,
    estimatesRoute,
    estimateRoute,
    peopleRoute,
    personRoute,
    companiesRoute,
    companyRoute,
    orphanedFilesRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPreloadStaleTime: 30_000,
  // The archive is read-only: loader data stays valid until the export is re-imported (full reload).
  defaultStaleTime: Infinity,
  scrollRestoration: true,
  defaultPendingMs: 300,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
