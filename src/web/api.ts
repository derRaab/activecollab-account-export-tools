/** Typed client for the local API. Response types come straight from the server's query functions. */
import type * as Q from "../server/queries";
import type { search, SearchType } from "../server/search";
import type { ExportInfo } from "../server/registry";
import type { DirListing } from "../server/browse";

type R<F extends (...a: never[]) => unknown> = NonNullable<ReturnType<F>>;

export type Overview = R<typeof Q.overview>;
export type Lookups = R<typeof Q.lookups>;
export type ProjectRow = R<typeof Q.projects>[number];
export type ProjectDetail = R<typeof Q.projectDetail>;
export type ProjectTasks = R<typeof Q.projectTasks>;
export type TaskRow = ProjectTasks["lists"][number]["tasks"][number];
export type DiscussionRow = R<typeof Q.projectDiscussions>[number];
export type ProjectNotes = R<typeof Q.projectNotes>;
export type ProjectFiles = R<typeof Q.projectFiles>;
export type Tracked = R<typeof Q.projectTracked>[number];
export type TaskDetail = R<typeof Q.taskDetail>;
export type Comment = TaskDetail["comments"][number];
export type DiscussionDetail = R<typeof Q.discussionDetail>;
export type NoteDetail = R<typeof Q.noteDetail>;
export type FileDetail = R<typeof Q.storedFileDetail>;
export type InvoiceRow = R<typeof Q.invoices>[number];
export type InvoiceDetail = R<typeof Q.invoiceDetail>;
export type EstimateRow = R<typeof Q.estimates>[number];
export type EstimateDetail = R<typeof Q.estimateDetail>;
export type PersonRow = R<typeof Q.people>[number];
export type PersonDetail = R<typeof Q.personDetail>;
export type CompanyRow = R<typeof Q.companies>[number];
export type CompanyDetail = R<typeof Q.companyDetail>;
export type OrphanedFile = R<typeof Q.orphanedFiles>[number];
export type SearchResult = R<typeof search>;
export type SearchHit = SearchResult["hits"][number];
export type { DirListing, ExportInfo, SearchType };
export type PersonRef = Q.PersonRef;
export type FileRow = Q.FileRow;
export type ParentLink = Q.ParentLink;
export type ExportState = { info: ExportInfo; overview: Overview | null };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(`API error ${status} (${code})`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) } });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? "error"), data);
  return data as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const api = {
  exports: () => request<{ exports: ExportInfo[]; active: string | null }>("/api/exports"),
  open: (dir: string) => request<ExportInfo>("/api/exports/open", { method: "POST", body: JSON.stringify({ dir }) }),
  reimport: (key: string) => request<ExportInfo>(`/api/exports/${key}/reimport`, { method: "POST", body: "{}" }),
  forget: (key: string) => request<{ ok: true }>(`/api/exports/${key}/forget`, { method: "POST", body: "{}" }),
  fs: (path?: string) => request<DirListing>(`/api/fs${qs({ path })}`),

  state: (key: string) => request<ExportState>(`/api/x/${key}`),
  lookups: (key: string) => request<Lookups>(`/api/x/${key}/lookups`),
  projects: (key: string, f: { q?: string; status?: string; category?: number; label?: number; company?: number }) => request<ProjectRow[]>(`/api/x/${key}/projects${qs(f)}`),
  project: (key: string, id: number) => request<ProjectDetail>(`/api/x/${key}/projects/${id}`),
  projectTasks: (key: string, id: number) => request<ProjectTasks>(`/api/x/${key}/projects/${id}/tasks`),
  projectDiscussions: (key: string, id: number) => request<DiscussionRow[]>(`/api/x/${key}/projects/${id}/discussions`),
  projectNotes: (key: string, id: number) => request<ProjectNotes>(`/api/x/${key}/projects/${id}/notes`),
  projectFiles: (key: string, id: number) => request<ProjectFiles>(`/api/x/${key}/projects/${id}/files`),
  projectTime: (key: string, id: number) => request<Tracked[]>(`/api/x/${key}/projects/${id}/time`),
  projectExpenses: (key: string, id: number) => request<Tracked[]>(`/api/x/${key}/projects/${id}/expenses`),
  task: (key: string, id: number) => request<TaskDetail>(`/api/x/${key}/tasks/${id}`),
  discussion: (key: string, id: number) => request<DiscussionDetail>(`/api/x/${key}/discussions/${id}`),
  note: (key: string, id: number) => request<NoteDetail>(`/api/x/${key}/notes/${id}`),
  file: (key: string, kind: "attachments" | "files", id: number) => request<FileDetail>(`/api/x/${key}/${kind}/${id}`),
  search: (key: string, p: { q: string; type?: string; project?: number; offset?: number }) => request<SearchResult>(`/api/x/${key}/search${qs({ ...p, limit: 50 })}`),
  invoices: (key: string) => request<InvoiceRow[]>(`/api/x/${key}/invoices`),
  invoice: (key: string, id: number) => request<InvoiceDetail>(`/api/x/${key}/invoices/${id}`),
  estimates: (key: string) => request<EstimateRow[]>(`/api/x/${key}/estimates`),
  estimate: (key: string, id: number) => request<EstimateDetail>(`/api/x/${key}/estimates/${id}`),
  people: (key: string) => request<PersonRow[]>(`/api/x/${key}/people`),
  person: (key: string, personKey: string) => request<PersonDetail>(`/api/x/${key}/people/${encodeURIComponent(personKey)}`),
  companies: (key: string) => request<CompanyRow[]>(`/api/x/${key}/companies`),
  company: (key: string, id: number) => request<CompanyDetail>(`/api/x/${key}/companies/${id}`),
  orphanedFiles: (key: string) => request<OrphanedFile[]>(`/api/x/${key}/orphaned-files`),
};

/** URL of an orphaned upload (`path` is `YYYY-MM/<name>` from upload_files). */
export const orphanUrl = (key: string, path: string, mode: "view" | "download") => `/api/x/${key}/orphaned-files/${path}/${mode}`;

/** URLs of stored files (always by record id). `inline` (images only) exists for attachments; project files use `view`. */
export const fileUrl = (key: string, kind: "attachment" | "file", id: number, mode: "view" | "download" | "inline") =>
  mode === "inline" && kind === "attachment" ? `/api/x/${key}/attachments/${id}/inline` : `/api/x/${key}/${kind === "file" ? "files" : "attachments"}/${id}/${mode === "inline" ? "view" : mode}`;
