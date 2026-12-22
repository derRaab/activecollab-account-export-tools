# Archive database

`bun run import [--export <dir>]` builds one SQLite file per export at `data/build/<exportKey>/archive.sqlite`. It first checks the project zips, then reads the project JSON straight from them in memory (nothing is written to the export directory), validates and imports every record and finishes with a count check. The build goes to `archive.sqlite.tmp` and replaces the previous file atomically, so the import can be repeated at any time.

## Principles

- **Nothing is lost silently.** Every record keeps its original JSON in `raw`, minus secret fields. Validation mismatches go to `import_issues`, reported by key path, kind and JSON type. Records that can't be stored (not an object, missing or invalid id, duplicate id) go to `rejected_records` with their raw JSON. The count check requires `imported + rejected = source` for every table.
- **Secrets are dropped** before anything is stored: the fields in `scripts/config/secret-fields.json`, plus any key whose name looks like a secret (`import_issues.kind = 'secret-dropped'`).
- **HTML is sanitized at import.** `body_html` is built from `body_formatted` (falling back to `body`) with an allowlist sanitizer ([src/import/sanitize.ts](../src/import/sanitize.ts)). Inline images that reference an attachment become `/api/attachments/<id>/inline`. Remote images become placeholders, so nothing is loaded from the network. Names and other text fields are **not** HTML: render them as text.
- **File paths are validated.** `local_path` is set only if `location` matches `YYYY-MM/<128 hex>[.ext]` and stays inside `upload/`. Otherwise it is NULL and an `unsafe-location` issue is recorded.

## Tables

One table per entity, named as below. Each has every schema field as a column (booleans as 0/1, arrays as JSON text), plus `raw`. Project-scoped tables always have `project_id` (taken from the zip when the record has no such field).

| Table | Source | Extra columns |
| --- | --- | --- |
| users, companies, teams, project_categories, project_labels, task_labels | top-level files | |
| invoices, estimates | top-level files | + `invoice_items` / `estimate_items` (`position` = order in `items[]`) |
| projects | project.json | `body_html`, `body_text` |
| signatures | signature.json | keyed by `project_id` |
| task_lists, subtasks, assignees, reactions, folders, notebooks, time_records, expenses | project files | |
| tasks, comments, discussions, notes | project files | `body_html`, `body_text` |
| attachments, project_files | attachments.json, files.json | `local_path`, `file_exists` |

Link tables (from id arrays): `task_label_links`, `task_assignees` (users), `project_members`, `note_contributors`.

Derived tables:

- `people`: current users (`key = 'user:<id>'`) and former users (`key = 'email:<email>'`, `is_former = 1`). Former users are referenced with id 0, and their identity survives only in the denormalized `*_name` / `*_email` fields. `ref_count` counts the references.
- `upload_files`: every path from `files_index.json` and every file on disk, with `in_index`, `on_disk` and the record that references it (`referenced_by_table`, `referenced_by_id`). NULL means an orphaned file.
- `search`: an FTS5 table (`title`, `body`, plus unindexed `entity`, `record_id`, `project_id`). It uses the `unicode61 remove_diacritics 2` tokenizer with prefix indexes. Comments use their parent's name as title.
- `meta`: schema version, export key and directory, import time, export timestamps and the list of secret fields.
- `import_issues`, `rejected_records`: see Principles.

## Conventions carried over from the export

Timestamps are unix seconds with `0` meaning not set, except the invoices' ISO date strings. Id references use `0` for none. Money values are decimal strings. See [export-format.md](export-format.md).
