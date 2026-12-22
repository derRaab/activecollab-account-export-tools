# Archive app

A local, read-only browser for an imported export. A Bun server on `127.0.0.1` serves a JSON API and the built React app.

## Running it

```sh
bun run app                          # build the UI, then serve on http://127.0.0.1:4318/
bun run serve [--port n] [--export <dir>]   # serve the existing build; --export opens (and imports) that export at startup
bun run dev                          # development: API with --watch on :4318, Vite on http://127.0.0.1:5173/
bun run build:exe [--outfile <path>] [--target <bun-target>]   # single executable, default dist/activecollab-archive
```

The start page explains what the app does. Until the first export is opened, it shows a three-step guide (plain text, not a card), and below the folder browser an **Open the sample export** link when `sample-export/` exists. Then it lists recently opened exports. Below is the folder browser. It starts in the app's `data/` folder (in the repository, or next to the single executable), or in the app folder or Home if that doesn't exist. Its shortcuts (Home, `data/`, `sample-export`) appear only for folders that exist. There is no shortcut to a default export. Opening a folder checks it with `validateExportDir`. If it has no archive database yet, or the schema version changed, the server imports it in a worker (zip check, validate, import, count check; the project zips are read in memory), and the page opens once the import is done. While it runs, the start page is replaced by a full-page importing view with the export's name and how long the import has been running (from `importStartedAt` in the export info, so it is right after a reload too). **Back to the start page** leaves it while the import keeps running in the background. A failed import shows **Try again** and points to `bun run import --export <folder>` for details. **Re-import** shows the same view. **Re-import** rebuilds the database, and **Forget** removes the export from the list without touching any files.

The recent list is stored in `data/build/recent.json`. The server only opens databases that were opened through the app or that a URL names by key. It never scans `data/build`.

## Single executable

`bun run build:exe` ([scripts/build-exe.ts](../scripts/build-exe.ts)) builds the app as one file with `bun build --compile`. The executable takes the same arguments as `bun run serve` (`--port`, `--export`) and needs neither Bun nor the repository. `--target` cross-compiles (for example `bun-linux-x64`, `bun-windows-x64`).

How it is put together:

- **UI:** `vite build` writes `dist/web`. The script then generates `dist/exe/main.ts`, which imports every file of `dist/web` with `type: "file"`, so they are embedded, and passes them to `runServer` ([src/server/main.ts](../src/server/main.ts)) as `staticFiles`. `createApp` serves them through the same code as `dist/web`: the same headers, cache rules and SPA fallback to `index.html`.
- **Import worker:** `src/server/import-worker.ts` is a second entrypoint of the build, with `--root .`, so inside the executable the worker is `./src/server/import-worker.ts` (`COMPILED_WORKER_ENTRY` in `registry.ts`). From source, the worker is still resolved relative to `registry.ts`.
- **Secret fields:** `scripts/config/secret-fields.json` is a static JSON import of `src/import/import.ts`, so it is bundled into the executable. To change the list, run `bun run analyze:secrets` and then rebuild.
- **Data location:** `IS_COMPILED` (in `src/lib/export-dir.ts`) is true when the modules are in Bun's virtual file system. Then `REPO_ROOT` is the **folder that holds the executable**, not the working directory, so the app keeps `data/build/` (archive databases and `recent.json`) next to the executable, and the folder browser starts in `data/` there. Move the executable together with its `data/` folder, or the recent list and databases are gone (opening an export again re-imports it). Databases from `bun run app` in the repository are not shared with the executable.
- **Network:** unchanged. The executable binds to `127.0.0.1` only and makes no external requests.

Smoke test: [tests/exe.test.ts](../tests/exe.test.ts) (part of `bun test`) builds the executable into a temporary folder, starts it from another working directory, opens a freshly generated sample export through the folder browser API, waits for the worker import, checks that the data lands next to the executable and that the secret fields were dropped, and requests every page and API route plus file downloads.

## URLs

Every record has a stable URL under its export key (the hash of the export's absolute path, see `exportKey`):

| Page | URL |
| --- | --- |
| Overview | `/x/<key>` |
| Projects (filters in the query: `q`, `status`, `company`, `category`, `label`) | `/x/<key>/projects` |
| Project, and its tabs | `/x/<key>/projects/<id>`, `…/tasks`, `…/discussions`, `…/notes`, `…/files`, `…/time`, `…/expenses` |
| Task, discussion, note (comments as `#comment-<id>`) | `/x/<key>/tasks/<id>`, `/x/<key>/discussions/<id>`, `/x/<key>/notes/<id>` |
| Attachment, project file | `/x/<key>/attachments/<id>`, `/x/<key>/files/<id>` |
| Search | `/x/<key>/search?q=…&type=…&project=…` |
| Invoices, estimates | `/x/<key>/invoices[/<id>]`, `/x/<key>/estimates[/<id>]` |
| People (`user:<id>` or, for former users, `email:<email>`) | `/x/<key>/people[/<personKey>]` |
| Companies | `/x/<key>/companies[/<id>]` |
| Orphaned files (uploads without a record) | `/x/<key>/orphaned-files` |

Every page with a table also takes `?sort=<column>` (ascending) or `?sort=-<column>` (descending), e.g. `/x/<key>/invoices?sort=-total` or `/x/<key>/projects?sort=-last-activity`. The column is named after its header, in lowercase words joined by hyphens (`balance-due`, `open-tasks`, `uploaded-by`). The task page has two tables and uses `sortTime` and `sortExpenses` instead. Without the parameter, or with an unknown column, the table uses its default order. Sorting replaces the current history entry instead of adding one, keeps the filters, and loads no data. `sort` is validated on the `/x/$key` route, so every page accepts it, and the projects loader ignores it.

The API mirrors these under `/api/x/<key>/…` ([src/server/app.ts](../src/server/app.ts)). Files are served at `/api/x/<key>/(attachments|files)/<id>/(view|download)`, and inline images at `/api/x/<key>/attachments/<id>/inline`. Orphaned files are served at `/api/x/<key>/orphaned-files/<YYYY-MM>/<name>/(view|download)`. The unkeyed `/api/attachments/<id>/inline`, which the importer writes into `body_html`, resolves against the export opened last. The API rewrites it to the keyed form when it returns `body_html`.

## Security

- **Network:** binds to `127.0.0.1` only. The UI and server make no external requests, and the UI uses no CDN or remote fonts.
- **Host and Origin checks:** requests with a non-loopback `Host` get 421 (DNS rebinding). `POST` requests must be `application/json` and, if they carry an `Origin`, come from a loopback origin. Only `GET`/`HEAD`/`POST` are allowed.
- **Headers on every response:** a strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; object-src 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, COOP/CORP `same-origin`, and a restrictive `Permissions-Policy`. The Vite build has no inline scripts, inline styles or `data:` URLs.
- **Rendering:** only `body_html` (sanitized at import) is rendered as HTML. Everything else is text, including task names and invoice line items, which sometimes contain markup. Label colors are applied only if they are hex colors.
- **Files:** looked up by numeric record id, never by a path from the request. `local_path` is checked again against `YYYY-MM/<128 hex>[.ext]`, resolved with `realpath`, and must stay inside `upload/`, so symlinks out of it are refused. Only PNG, JPEG, GIF, WebP, AVIF, BMP, PDF and plain text are shown inline. Everything else, including SVG and HTML, is sent as `application/octet-stream` with `Content-Disposition: attachment`. File responses carry `Content-Disposition` with an RFC 5987 file name, and a CSP with `sandbox` (PDFs: the same without `sandbox`, so the browser's viewer works).
- **Orphaned files:** they have no record, so the URL names the upload (`YYYY-MM` and `<128 hex>[.ext]`, both checked by pattern). It is served only if exactly that path is a row in `upload_files` with no referencing record and `on_disk = 1`, and then it goes through the same `resolveStored` checks (pattern, `realpath` inside `upload/`). Their type is detected from the first 4 KiB (PNG, JPEG, GIF, WebP, PDF, ZIP, UTF-8 text, otherwise `application/octet-stream`), never from the extension, and the usual inline rules apply. Uploads that have a record are not served on this route.
- **Search:** user input is split into word tokens, and each becomes a quoted FTS5 prefix term, so no FTS5 syntax can be injected. Highlights use control characters that the UI turns into `<mark>` elements, never HTML.
- **Logs and errors:** value-free (route with ids masked, error class name). API errors are codes only.

Tests: [tests/server.test.ts](../tests/server.test.ts) (headers, Host/Origin checks, path traversal incl. tampered `local_path` and symlinks, file types, search, records, export opening, folder browser).

## Code

- [src/server/](../src/server/): `app.ts` (routes, static files), `queries.ts` (read-only SQL to JSON), `search.ts`, `files.ts`, `security.ts`, `registry.ts` (exports, databases, imports), `browse.ts` (folder browser), `import-worker.ts`.
- [src/web/](../src/web/): `router.tsx` (route tree and loaders), `api.ts` (typed client, response types inferred from `queries.ts`), `pages/`, `components/`.
- Tables: every table uses `DataTable` ([src/web/components/table.tsx](../src/web/components/table.tsx)), sortable by each column with a click on its header (again to reverse, a third time for the original order). Text columns sort naturally, case-insensitive and locale-aware (`Ä` next to `A`, `Task 2` before `Task 10`), and number, amount and date columns numerically. Empty values and unset dates stay at the bottom. The sort order is in the URL (see below). Test: [tests/web-table.test.tsx](../tests/web-table.test.tsx).
- `src/server/main.ts`: `runServer`, the startup shared by `scripts/serve.ts` and the executable.
- [scripts/serve.ts](../scripts/serve.ts), [scripts/dev.ts](../scripts/dev.ts), [scripts/build-exe.ts](../scripts/build-exe.ts).

## Orphaned files

**Orphaned files** in the sidebar (and the count on the overview) lists every upload that no attachment or project file points to (`upload_files.referenced_by_table IS NULL`). Each row has the folder and shortened file name, the detected type, the size, and whether the file is in `files_index.json` and on disk. Images get a thumbnail. Images, PDFs and text files can be opened, and every file on disk can be downloaded. Entries of `files_index.json` whose file is missing are listed but can't be opened.

## Not in the MVP

Teams (empty in the export).
