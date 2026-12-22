# Archive app

A local, read-only browser for an imported export. A Bun server on `127.0.0.1` serves a JSON API and the built React app.

## Running it

```sh
bun run app                          # build the UI, then serve on http://127.0.0.1:4318/
bun run serve [--port n] [--export <dir>]   # serve the existing build; --export opens (and imports) that export at startup
bun run dev                          # development: API with --watch on :4318, Vite on http://127.0.0.1:5173/
```

The start page lists recently opened exports and has a folder browser. Opening a folder checks it with `validateExportDir`. If it has no archive database yet, or the schema version changed, the server imports it in a worker (unzip, validate, import, count check), and the page opens once the import is done. **Re-import** rebuilds the database, and **Forget** removes the export from the list without touching any files.

The recent list is stored in `data/build/recent.json`. The server only opens databases that were opened through the app or that a URL names by key. It never scans `data/build`.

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

The API mirrors these under `/api/x/<key>/…` ([src/server/app.ts](../src/server/app.ts)). Files are served at `/api/x/<key>/(attachments|files)/<id>/(view|download)`, and inline images at `/api/x/<key>/attachments/<id>/inline`. The unkeyed `/api/attachments/<id>/inline`, which the importer writes into `body_html`, resolves against the export opened last. The API rewrites it to the keyed form when it returns `body_html`.

## Security

- **Network:** binds to `127.0.0.1` only. The UI and server make no external requests, and the UI uses no CDN or remote fonts.
- **Host and Origin checks:** requests with a non-loopback `Host` get 421 (DNS rebinding). `POST` requests must be `application/json` and, if they carry an `Origin`, come from a loopback origin. Only `GET`/`HEAD`/`POST` are allowed.
- **Headers on every response:** a strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; object-src 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, COOP/CORP `same-origin`, and a restrictive `Permissions-Policy`. The Vite build has no inline scripts, inline styles or `data:` URLs.
- **Rendering:** only `body_html` (sanitized at import) is rendered as HTML. Everything else is text, including task names and invoice line items, which sometimes contain markup. Label colors are applied only if they are hex colors.
- **Files:** looked up by numeric record id, never by a path from the request. `local_path` is checked again against `YYYY-MM/<128 hex>[.ext]`, resolved with `realpath`, and must stay inside `upload/`, so symlinks out of it are refused. Only PNG, JPEG, GIF, WebP, AVIF, BMP, PDF and plain text are shown inline. Everything else, including SVG and HTML, is sent as `application/octet-stream` with `Content-Disposition: attachment`. File responses carry `Content-Disposition` with an RFC 5987 file name, and a CSP with `sandbox` (PDFs: the same without `sandbox`, so the browser's viewer works).
- **Search:** user input is split into word tokens, and each becomes a quoted FTS5 prefix term, so no FTS5 syntax can be injected. Highlights use control characters that the UI turns into `<mark>` elements, never HTML.
- **Logs and errors:** value-free (route with ids masked, error class name). API errors are codes only.

Tests: [tests/server.test.ts](../tests/server.test.ts) (headers, Host/Origin checks, path traversal incl. tampered `local_path` and symlinks, file types, search, records, export opening, folder browser).

## Code

- [src/server/](../src/server/): `app.ts` (routes, static files), `queries.ts` (read-only SQL to JSON), `search.ts`, `files.ts`, `security.ts`, `registry.ts` (exports, databases, imports), `browse.ts` (folder browser), `import-worker.ts`.
- [src/web/](../src/web/): `router.tsx` (route tree and loaders), `api.ts` (typed client, response types inferred from `queries.ts`), `pages/`, `components/`.
- [scripts/serve.ts](../scripts/serve.ts), [scripts/dev.ts](../scripts/dev.ts).

## Not in the MVP

Teams (empty in the export), a list of orphaned uploads, and a single executable (`bun build --compile`; the import worker and `dist/web` would need to be embedded).
