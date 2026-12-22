# ActiveCollab archive

**TL;DR:** `bun install && bun run app`, then open your export folder.

> **Status: early draft.** This was built quickly to keep one account's export readable, so expect rough edges. Missing a feature or found a bug? [Open an issue](https://github.com/derRaab/activecollab-account-export-tools/issues).

Keep your ActiveCollab account readable after you stop using ActiveCollab. This app turns a full **account export** into a local, searchable archive you open in your browser: projects, task lists, tasks with subtasks and comments, discussions, notes, files and attachments, time records, expenses, invoices and estimates with line items, people (including former users) and companies.

- **Offline and private:** runs only on your computer (`127.0.0.1`), makes no requests to the internet, and never changes the export.
- **Searchable:** full-text search across tasks, comments, discussions, notes, files, invoices and people.
- **Linkable:** every record, filter and sort order has a stable URL you can bookmark.
- **Files included:** preview images, PDFs and text files, and download everything else.

![A project's task lists in the archive app (invented sample data)](docs/images/project.png)

## Requirements

- **[Bun](https://bun.sh) 1.4 or newer** (tested with 1.4.3). Install it with one of:
  ```sh
  curl -fsSL https://bun.sh/install | bash        # macOS, Linux
  brew install oven-sh/bun/bun                     # Homebrew
  powershell -c "irm bun.sh/install.ps1 | iex"    # Windows (the app is untested on Windows)
  ```
- **Node.js is not enough:** the app uses Bun's built-in SQLite, web server, HTML sanitizer and test runner. You don't need Node.js or npm at all.
- A current browser.

Don't want to install Bun on the computer that keeps the archive? Build a [single executable](#single-executable) once and copy it there.

## Quick start

```sh
git clone <repository-url>
cd activecollab-account-export-tools
bun install          # dependencies, plus the git hook that keeps export data out of commits
bun run app          # builds the UI and starts the app
```

Then open **http://127.0.0.1:4318/**. The start page walks you through opening your export:

1. **Get your account export** from ActiveCollab. If it came as a ZIP file, unpack it.
2. **Find its folder** in the app's folder browser. An export folder contains `users.json`, `projects/` and `upload/`.
3. **Open it.** The first time, the app imports the export into a local database (this can take a few minutes for a large account). After that it opens instantly.

You can keep the export anywhere. Inside the repository, `data/` is git-ignored: the scripts use `data/export/` if it exists, or else the only export folder in `data/` (with several, pass `--export <dir>`). The app can hold several exports and switch between them.

### Try it without a real export

```sh
bun run sample       # writes an invented sample export to sample-export/
bun run app
```

Then click **Open the sample export** on the start page.

## What the app writes, and where

- **The export folder stays read-only.** The project ZIPs in `projects/` are read in memory, never unpacked, so nothing in the export folder is created, changed or deleted. (Folders that older versions unpacked next to the ZIPs are ignored. You can delete them yourself if you like.)
- Everything else goes to `data/build/<exportKey>/`, mainly `archive.sqlite`, one database per export. `<exportKey>` is a hash of the export's path. To start over, use **Re-import** on the start page, or delete that folder.
- `data/` is git-ignored, and the pre-commit hook refuses commits that contain anything from it or values from the export.

## Single executable

```sh
bun run build:exe    # writes dist/activecollab-archive
```

The executable contains the whole app and needs neither Bun nor this repository. Start it, open http://127.0.0.1:4318/, and pick your export. It keeps its data in a `data/` folder next to itself, so move the two together. `--target` builds for another platform, for example `bun run build:exe --target bun-linux-x64`. Details are in [docs/app.md](docs/app.md#single-executable).

## Commands

| Command | What it does |
| --- | --- |
| `bun run app` | Build the UI and serve the app on http://127.0.0.1:4318/ |
| `bun run serve [--port n] [--export <dir>]` | Serve without rebuilding; `--export` opens (and imports) that export at startup |
| `bun run build:exe` | Build the single executable |
| `bun run sample` | Create the invented sample export in `sample-export/` |
| `bun run import [--export <dir>]` | Import an export from the command line (the app does this for you) |
| `bun run check-zips [--export <dir>]` | Check every project ZIP (contents, sizes, checksums) without unpacking anything |
| `bun run analyze [--export <dir>]` | Value-free structure reports about an export, written to `data/build/<exportKey>/reports` |
| `bun run dev` | Development: API with reload plus Vite on http://127.0.0.1:5173/ |
| `bun test`, `bun run typecheck`, `bun run leak-check` | Tests, type check, and the check for export values in files that would be committed |

## Troubleshooting

- **Port 4318 is in use:** start with `bun run serve --port 4400` (or the executable with `--port 4400`).
- **"This folder is not a complete export":** the message lists what's missing. Point the browser at the folder that directly contains `users.json`, `projects/` and `upload/`, not a parent folder or the ZIP file.
- **"Import failed":** click **Import and open** to try again. If it keeps failing, run `bun run import --export <dir>` in a terminal. It reports counts, validation issues and the failed check, without showing data from the export.
- **A commit fails with "leak-check: FAILED":** the pre-commit hook compares your changes against every export it can find (each export folder in `data/`, plus the exports you opened in the app) and refuses to commit if it finds none. Put the export in `data/`, open it once in the app, or set `AC_EXPORT_DIR` to its folder. On a machine that never had an export (`data/` empty, only the sample export ever opened), the check is skipped with a notice, so contributors can commit.
- **"Needs re-import":** a newer version of the app changed the database. Click **Import and open** once.

## Documentation

- [docs/app.md](docs/app.md): the app (URLs, security, single executable)
- [docs/database.md](docs/database.md): the archive database
- [docs/export-format.md](docs/export-format.md): what an ActiveCollab account export contains
- [CLAUDE.md](CLAUDE.md): privacy rules for working on this code, and the project status

When working on the code, use only the invented sample export for development, tests and screenshots, and never commit anything from `data/`.

## License

[MIT](LICENSE)
