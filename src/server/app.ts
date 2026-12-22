/**
 * The local API and static file server, as one fetch handler (tests call it without a socket).
 *
 *   /api/exports, /api/exports/open, /api/fs        choose and open exports
 *   /api/x/<exportKey>/…                             read-only data of one export
 *   /api/x/<key>/orphaned-files/<YYYY-MM>/<name>/…  uploads without a record (looked up in upload_files)
 *   /api/attachments/<id>/inline                     inline image of the active export (URL written by the importer)
 *   everything else                                  the built web app (SPA fallback to index.html)
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { listDir } from "./browse";
import { resolveStored, serveStored, sniffMime } from "./files";
import * as Q from "./queries";
import { metaOf, OpenError, Registry } from "./registry";
import { search, SEARCH_TYPES, type SearchType } from "./search";
import { hostAllowed, mutationAllowed, secure } from "./security";

export interface AppOptions {
  registry: Registry;
  /** Built web app (dist/web). Optional in development, where Vite serves the UI. */
  staticDir?: string | null;
  /** The built web app embedded in the single executable; takes precedence over `staticDir`. */
  staticFiles?: StaticFiles | null;
}

/** Files of the built web app by URL path (`/index.html`, `/assets/…`) to a path `Bun.file` can read. */
export type StaticFiles = ReadonlyMap<string, string>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const error = (status: number, code: string, extra: Record<string, unknown> = {}) => json({ error: code, ...extra }, status);
const notFound = () => error(404, "not-found");

const ID = /^\d{1,15}$/;
const toId = (s: string | undefined): number | null => (s && ID.test(s) ? Number(s) : null);
const intParam = (u: URL, name: string): number | undefined => {
  const v = u.searchParams.get(name);
  return v !== null && ID.test(v) ? Number(v) : undefined;
};

type Handler = (m: string[], url: URL, req: Request) => Response | Promise<Response>;

export function createApp({ registry, staticDir = null, staticFiles = null }: AppOptions) {
  const uploadDirs = new Map<string, string>();
  const uploadDirOf = (key: string, db: NonNullable<ReturnType<Registry["db"]>>) => {
    let d = uploadDirs.get(key);
    if (!d) {
      d = join(metaOf(db).export_dir ?? "/nonexistent", "upload");
      uploadDirs.set(key, d);
    }
    return d;
  };

  /** Run a handler against the database of `key`, or answer why it isn't available. */
  const withDb = (key: string, fn: (c: Q.Ctx) => unknown) => {
    const db = registry.db(key);
    if (!db) {
      const info = registry.infoByKey(key);
      return info ? error(409, "not-ready", { status: info.status }) : notFound();
    }
    const out = fn(Q.ctxFor(db, key));
    if (out instanceof Response) return out;
    return out === null || out === undefined ? notFound() : json(out);
  };

  const file = (key: string, kind: "attachment" | "file", idStr: string | undefined, mode: "inline" | "preview" | "download") =>
    withDb(key, (c) => {
      const id = toId(idStr);
      if (id === null) return null;
      const rec = Q.storedFileLocation(c, kind, id);
      if (!rec) return null;
      const abs = resolveStored(uploadDirOf(key, c.db), rec.local_path);
      if (!abs) return error(404, "file-unavailable");
      return serveStored(abs, rec.name, rec.mime_type, { disposition: mode === "download" ? "attachment" : "inline", imagesOnly: mode === "inline" }) ?? error(415, "not-an-image");
    });

  /** An orphaned upload, selected by its `upload_files` path; the file itself is resolved like any stored file. */
  const orphan = (key: string, month: string, name: string, mode: "preview" | "download") =>
    withDb(key, (c) => {
      const rec = Q.orphanedFileLocation(c, `${month}/${name}`);
      if (!rec) return null;
      const abs = resolveStored(uploadDirOf(key, c.db), rec.path);
      if (!abs) return error(404, "file-unavailable");
      return serveStored(abs, name, sniffMime(abs), { disposition: mode === "download" ? "attachment" : "inline" });
    });

  const get: [RegExp, Handler][] = [
    [/^\/api\/exports$/, () => json({ exports: registry.list(), active: registry.active })],
    [
      /^\/api\/fs$/,
      (_m, u) => {
        const last = registry.readRecent()[0]?.dir;
        return json(listDir(u.searchParams.get("path"), last ? dirname(last) : null));
      },
    ],
    [/^\/api\/attachments\/([^/]+)\/inline$/, (m) => (registry.active ? file(registry.active, "attachment", m[1], "inline") : notFound())],
    [
      /^\/api\/x\/([^/]+)$/,
      (m) => {
        const info = registry.infoByKey(m[1]!);
        if (!info) return notFound();
        const db = registry.db(m[1]!);
        return json({ info, overview: db ? Q.overview(Q.ctxFor(db, m[1]!)) : null });
      },
    ],
    [/^\/api\/x\/([^/]+)\/lookups$/, (m) => withDb(m[1]!, Q.lookups)],
    [
      /^\/api\/x\/([^/]+)\/projects$/,
      (m, u) =>
        withDb(m[1]!, (c) => {
          const s = u.searchParams.get("status");
          return Q.projects(c, {
            q: u.searchParams.get("q") ?? undefined,
            status: s === "active" || s === "completed" ? s : "all",
            category: intParam(u, "category"),
            label: intParam(u, "label"),
            company: intParam(u, "company"),
          });
        }),
    ],
    [/^\/api\/x\/([^/]+)\/projects\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.projectDetail(c, Number(m[2])))],
    [
      /^\/api\/x\/([^/]+)\/projects\/(\d+)\/(tasks|discussions|notes|files|time|expenses)$/,
      (m) =>
        withDb(m[1]!, (c) => {
          const id = Number(m[2]);
          switch (m[3]) {
            case "tasks":
              return Q.projectTasks(c, id);
            case "discussions":
              return Q.projectDiscussions(c, id);
            case "notes":
              return Q.projectNotes(c, id);
            case "files":
              return Q.projectFiles(c, id);
            case "time":
              return Q.projectTracked(c, id, "time_records");
            default:
              return Q.projectTracked(c, id, "expenses");
          }
        }),
    ],
    [/^\/api\/x\/([^/]+)\/tasks\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.taskDetail(c, Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/discussions\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.discussionDetail(c, Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/notes\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.noteDetail(c, Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/attachments\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.storedFileDetail(c, "attachment", Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/files\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.storedFileDetail(c, "file", Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/attachments\/([^/]+)\/inline$/, (m) => file(m[1]!, "attachment", m[2], "inline")],
    [/^\/api\/x\/([^/]+)\/(attachments|files)\/([^/]+)\/(view|download)$/, (m) => file(m[1]!, m[2] === "files" ? "file" : "attachment", m[3], m[4] === "view" ? "preview" : "download")],
    [
      /^\/api\/x\/([^/]+)\/search$/,
      (m, u) =>
        withDb(m[1]!, (c) => {
          const t = u.searchParams.get("type");
          return search(c, {
            q: (u.searchParams.get("q") ?? "").slice(0, 500),
            type: t && t in SEARCH_TYPES ? (t as SearchType) : undefined,
            project: intParam(u, "project"),
            limit: intParam(u, "limit"),
            offset: intParam(u, "offset"),
          });
        }),
    ],
    [/^\/api\/x\/([^/]+)\/invoices$/, (m) => withDb(m[1]!, Q.invoices)],
    [/^\/api\/x\/([^/]+)\/invoices\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.invoiceDetail(c, Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/estimates$/, (m) => withDb(m[1]!, Q.estimates)],
    [/^\/api\/x\/([^/]+)\/estimates\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.estimateDetail(c, Number(m[2])))],
    [/^\/api\/x\/([^/]+)\/people$/, (m) => withDb(m[1]!, Q.people)],
    [/^\/api\/x\/([^/]+)\/people\/([^/]+)$/, (m) => withDb(m[1]!, (c) => {
        let key: string;
        try {
          key = decodeURIComponent(m[2]!);
        } catch {
          return null;
        }
        return Q.personDetail(c, key);
      })],
    [/^\/api\/x\/([^/]+)\/companies$/, (m) => withDb(m[1]!, Q.companies)],
    [
      /^\/api\/x\/([^/]+)\/orphaned-files$/,
      (m) =>
        withDb(m[1]!, (c) => {
          const dir = uploadDirOf(m[1]!, c.db);
          return Q.orphanedFiles(c, (p) => {
            const abs = resolveStored(dir, p);
            return abs ? sniffMime(abs) : null;
          });
        }),
    ],
    [
      /^\/api\/x\/([^/]+)\/orphaned-files\/(\d{4}-\d{2})\/([0-9a-f]{128}(?:\.[A-Za-z0-9]{1,10})?)\/(view|download)$/,
      (m) => orphan(m[1]!, m[2]!, m[3]!, m[4] === "view" ? "preview" : "download"),
    ],
    [/^\/api\/x\/([^/]+)\/companies\/(\d+)$/, (m) => withDb(m[1]!, (c) => Q.companyDetail(c, Number(m[2])))],
  ];

  const post: [RegExp, Handler][] = [
    [
      /^\/api\/exports\/open$/,
      async (_m, _u, req) => {
        const body = (await req.json().catch(() => null)) as { dir?: unknown } | null;
        if (!body || typeof body.dir !== "string" || !body.dir.startsWith("/")) return error(400, "bad-request");
        try {
          return json(registry.open(body.dir));
        } catch (e) {
          if (e instanceof OpenError) return error(422, "not-an-export", { missing: e.missing });
          throw e;
        }
      },
    ],
    [
      /^\/api\/exports\/([^/]+)\/reimport$/,
      (m) => {
        try {
          const info = registry.reimport(m[1]!);
          return info ? json(info) : notFound();
        } catch (e) {
          if (e instanceof OpenError) return error(422, "not-an-export", { missing: e.missing });
          throw e;
        }
      },
    ],
    [
      /^\/api\/exports\/([^/]+)\/forget$/,
      (m) => {
        registry.forget(m[1]!);
        return json({ ok: true });
      },
    ],
  ];

  const staticRoot = staticDir && existsSync(staticDir) ? realpathSync(staticDir) : null;
  /** A file of the built app for a decoded URL path, or null. */
  const findStatic: ((rel: string) => string | null) | null = staticFiles
    ? (rel) => staticFiles.get(rel) ?? null
    : staticRoot
      ? (rel) => {
          const abs = resolve(staticRoot, `.${rel}`);
          if (!abs.startsWith(staticRoot + sep) || !existsSync(abs) || !statSync(abs).isFile()) return null;
          const real = realpathSync(abs);
          return real.startsWith(staticRoot + sep) ? real : null;
        }
      : null;
  const serveStatic = (pathname: string): Response => {
    if (!findStatic) return new Response("The web app is not built. Run `bun run app` (or `bun run dev` for development).", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    let rel: string;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return notFound();
    }
    const found = findStatic(rel);
    if (found) {
      const immutable = rel.startsWith("/assets/");
      return new Response(Bun.file(found), { headers: { "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache" } });
    }
    // Client-side routes get the app shell (record URLs can contain dots, e.g. people/email:a@b.example).
    const index = findStatic("/index.html");
    if (rel.startsWith("/assets/") || !index) return notFound();
    return new Response(Bun.file(index), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
  };

  async function handle(req: Request): Promise<Response> {
    if (!hostAllowed(req)) return error(421, "host-not-allowed");
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method === "HEAD" ? "GET" : req.method;
    if (path.startsWith("/api/")) {
      if (method === "POST") {
        if (!mutationAllowed(req)) return error(403, "forbidden");
        for (const [re, h] of post) {
          const m = re.exec(path);
          if (m) return h(m, url, req);
        }
        return notFound();
      }
      if (method !== "GET") return error(405, "method-not-allowed");
      for (const [re, h] of get) {
        const m = re.exec(path);
        if (m) return h(m, url, req);
      }
      return notFound();
    }
    if (method !== "GET") return error(405, "method-not-allowed");
    return serveStatic(path);
  }

  return async (req: Request): Promise<Response> => {
    let res: Response;
    try {
      res = await handle(req);
    } catch (e) {
      // Value-free: no messages, which could contain record data or paths.
      console.error(`request failed: ${req.method} ${new URL(req.url).pathname.replace(/\/\d+/g, "/<id>")} (${e instanceof Error ? e.name : "error"})`);
      res = error(500, "internal-error");
    }
    return secure(res);
  };
}
