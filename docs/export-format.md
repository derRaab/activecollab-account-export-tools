# ActiveCollab account export: format

ActiveCollab doesn't document this format. Everything here was derived from one real export using value-free scripts (`bun run analyze`). Field types are in [`src/types/export.ts`](../src/types/export.ts). Absolute record counts are left out on purpose. They are in the local reports under `data/build/<exportKey>/reports/`.

Confidence: **observed** = true for every record of the analysed export. **Assumed** = an interpretation that is plausible but not verified.

## Layout

```
<export>/
  users.json  companies.json  teams.json
  project_categories.json  project_labels.json  task_labels.json
  invoices.json  estimates.json
  projects/
    <project-slug>-<projectId>.zip            # one zip per project, read in memory (never extracted)
      <userId>-project-<projectId>-for-member-<memberId>/   # the zip's only folder
        project.json  signature.json
        task_lists.json  tasks.json  subtasks.json  assignees.json
        comments.json  reactions.json  attachments.json
        files.json  folders.json  discussions.json
        notebooks.json  notes.json  time_records.json  expenses.json
  upload/
    files_index.json                          # array of paths relative to upload/
    YYYY-MM/<128 hex chars>[.<ext>]           # uploaded file contents
```

- Every JSON file is valid UTF-8 without a BOM. No U+FFFD, mojibake or control characters were found in any string.
- Every JSON root is an array of records, except `project.json` and `signature.json`, which hold a single object.
- Every key appears in every record of its file. There are no optional keys, and no keys that look like data (emails, ids, dates) used as object keys.
- Zip file names start with a project slug, which can contain digits and customer names. The trailing number is the project id. Every zip holds exactly one inner folder whose `projectId` matches. No zip contains unsafe paths.
- Each project zip contains the same 16 files. The tools read them straight from the zip (central directory, stored or deflated members, size and CRC-32 checked) and never write to the export directory. `bun run check-zips` checks every zip. Zip64, multi-disk and encrypted zips are not supported and are reported as errors.

## Conventions

| Convention | Applies to | Confidence |
| --- | --- | --- |
| Timestamps are unix **seconds** (`*_on`, `record_date`, `timestamp`); `0` means not set | everything except invoices' date fields | observed |
| `invoices.due_on`, `issued_on`, `last_payment_on` are `YYYY-MM-DD`; `invoices.sent_on` is `YYYY-MM-DD HH:MM:SS` | invoices | observed. Time zone **unknown** (assumed UTC) |
| Reference ids use `0` for "none" (`null` only in `subtasks.assignee_id`/`delegated_by_id` and `invoices.project_id`) | all `*_id` | observed |
| Money and quantities are decimal **strings** | invoices, estimates, line items, `tasks.estimate` | observed |
| `time_records.value` and `assignees.estimate` are numbers in hours | | assumed (unit not stated) |
| Who did something is denormalized: `*_by_id`, `*_by_name`, `*_by_email` (`user_id`/`user_name`/`user_email` on time records and expenses) | almost all | observed |
| Polymorphic links: `parent_type` + `parent_id` | assignees, attachments, comments, reactions, time_records, expenses | observed |
| `body` is raw HTML; `body_formatted` is the rendered variant (adds `target`/`rel` to links, `attachment-id` on inline images) | tasks, comments, notes, discussions, project | observed. Mostly identical |
| `is_trashed` is always `false` | all entities | observed. The export seems to exclude trashed items (assumed) |

## Entities

| Entity | File | Key | Notes |
| --- | --- | --- | --- |
| User | users.json | id | `type`: Owner / Member / Client. No password or token fields. |
| Company | companies.json | id | |
| Team | teams.json | – | Empty array. Structure unknown. |
| ProjectCategory | project_categories.json | id | |
| ProjectLabel | project_labels.json | id | `color` is a hex CSS color. |
| TaskLabel | task_labels.json | id | `color` may be empty. |
| Invoice | invoices.json | id | Embedded `items[]` (LineItem). `project_id` is almost always null. |
| Estimate | estimates.json | id | Embedded `items[]`. `status`: draft / won / lost. |
| Project | project.json | id | Holds `*_ids` arrays for each child entity (all match 100%). `is_completed` marks archived projects. |
| Signature | signature.json | – | `timestamp` (export time), `changes_since` (always 0 = full export), `export_routine_version`. |
| TaskList | task_lists.json | id | `project_id`. |
| Task | tasks.json | id | `task_list_id`, `label_ids[]`, `assignee_ids[]` (users). `task_number` is per project. |
| Subtask | subtasks.json | id | `task_id`. |
| Assignee | assignees.json | id | Task ↔ user assignment with estimate (`parent_type` is always Task). |
| Comment | comments.json | id | Parent: Task, Discussion or Note. |
| Reaction | reactions.json | id | Parent: Comment. `type`: ThumbsUp/Heart/Applause/Party/SmileReaction. |
| Attachment | attachments.json | id | Parent: Task or Comment. `type` WarehouseAttachment. File in `upload/<location>`. |
| ProjectFile | files.json | id | Project "Files" section. `type` WarehouseFile. File in `upload/<location>`. |
| Folder | folders.json | id | One `RootFolder` per project. `files.folder_id` is always 0. |
| Discussion | discussions.json | id | Comments via `parent_type = Discussion`. |
| Notebook | notebooks.json | id | `notes.notebook_id`, where 0 means no notebook. |
| Note | notes.json | id | `contributors[]` (user ids). |
| TimeRecord | time_records.json | id | Parent: Task or Project. `job_type_id` has no matching list in the export. |
| Expense | expenses.json | id | Parent: Task or Project. `category_id` has no matching list in the export. |
| FilesIndex | upload/files_index.json | – | Array of `YYYY-MM/<hash>[.ext]` paths. |

## Relationships

All checks are in `bun run analyze:relations`. These were the results for the analysed export:

- **Every non-zero id reference resolves (100%).** Polymorphic `parent_id` values resolve 100% for every `parent_type`.
- Ids are unique within each entity, also across projects. No record appears in two project zips.
- Each project-scoped record's `project_id` equals the project id of its zip.
- **Cross-project task lists:** a small number of tasks have a `task_list_id` that belongs to *another* project. These tasks were probably moved between projects. The app must not assume a task's list is in the same project.
- **Former users:** many `*_by_id` / `user_id` values are `0` while `*_name` / `*_email` are still filled. Their emails don't belong to any current user, so these are most likely deleted users. Show the denormalized name and email.
- **Files:** `attachments.location` and `files.location` match a `files_index.json` entry and an existing file under `upload/` 1:1. No location is shared by two records. For every referenced file, the size and **md5 match** the record. A few files on disk (and in the index) are referenced by no record.
- `job_type_id`, `currency_id` and `expenses.category_id` point to lists that aren't in the export.

```mermaid
erDiagram
  COMPANY ||--o{ USER : company_id
  COMPANY ||--o{ PROJECT : company_id
  PROJECT_CATEGORY ||--o{ PROJECT : category_id
  PROJECT_LABEL ||--o{ PROJECT : label_id
  USER ||--o{ PROJECT : "leader_id, member_ids"
  PROJECT ||--o{ TASK_LIST : project_id
  PROJECT ||--o{ TASK : project_id
  TASK_LIST ||--o{ TASK : "task_list_id (may cross projects)"
  TASK ||--o{ SUBTASK : task_id
  TASK ||--o{ ASSIGNEE : "parent (Task)"
  USER ||--o{ ASSIGNEE : user_id
  TASK_LABEL }o--o{ TASK : label_ids
  TASK ||--o{ COMMENT : "parent (Task)"
  DISCUSSION ||--o{ COMMENT : "parent (Discussion)"
  NOTE ||--o{ COMMENT : "parent (Note)"
  COMMENT ||--o{ REACTION : "parent (Comment)"
  TASK ||--o{ ATTACHMENT : "parent (Task)"
  COMMENT ||--o{ ATTACHMENT : "parent (Comment)"
  ATTACHMENT ||--|| UPLOAD_FILE : location
  PROJECT ||--o{ PROJECT_FILE : project_id
  FOLDER ||--o{ PROJECT_FILE : "folder_id (always 0)"
  PROJECT_FILE ||--|| UPLOAD_FILE : location
  PROJECT ||--|| FOLDER : "project_id (root)"
  PROJECT ||--o{ DISCUSSION : project_id
  PROJECT ||--o{ NOTEBOOK : project_id
  NOTEBOOK ||--o{ NOTE : notebook_id
  PROJECT ||--o{ NOTE : project_id
  TASK ||--o{ TIME_RECORD : "parent (Task)"
  PROJECT ||--o{ TIME_RECORD : "parent (Project)"
  TASK ||--o{ EXPENSE : "parent (Task)"
  PROJECT ||--o{ EXPENSE : "parent (Project)"
  USER ||--o{ TIME_RECORD : user_id
  PROJECT |o--o{ INVOICE : "project_id (rare)"
  INVOICE ||--o{ LINE_ITEM : items
  ESTIMATE ||--o{ LINE_ITEM : items
```

## HTML

- HTML appears in `body` / `body_formatted` of tasks, comments, notes and discussions, and also in **task names and invoice/estimate line item descriptions**. Those include tags like `svg`, `style`, `noscript`, `button` and `canvas`. Everything must be sanitized, including names.
- Tags used in bodies: `p br span div a strong em u del li ul ol blockquote pre code h1 h3 table tbody thead tr td th img`.
- `img src` is almost always an absolute URL, which presumably points to the retired instance and will break. Inline images also carry `object-id` (`body`) / `attachment-id` (`body_formatted`) plus `image-type`. They identify the attachment record (verified: 100% match on the same parent), so they map to local files.
- Links: mostly absolute http(s). There are also `mailto:`, relative links (probably to the old instance) and a few other schemes. Mentions use `data-user-id`. Entity links use `data-entity-type` / `data-entity-id`.

## Uploaded files

- File names are 128 hex characters. The extension comes from the original file. A few files have no extension.
- `mime_type` comes from ActiveCollab. Detection by file content (`file --mime-type`) mostly agrees. Notable exceptions: Adobe Illustrator files (`application/postscript`) are detected as PDF, so PDF preview works for them, plus a handful of Office, font and text files.
- The original file name is `attachments.name` / `files.name`.

## Secrets and sensitive fields

These are excluded from import (`scripts/config/secret-fields.json`):

| Field | Why |
| --- | --- |
| `invoices.hash`, `estimates.hash` | Public access hashes for client-facing links. |
| `attachments.*_url`, `files.*_url` (`download_url`, `preview_url`, `thumbnail_url`) | Hosted URLs of the retired instance with token-like path segments. Useless offline. |

No password hashes, API tokens or session fields exist. Personal data that the archive **does** keep: user names, emails, phones, IM handles, company names and addresses, and all denormalized `*_name` / `*_email` fields.

## Open questions

1. **"for-member-&lt;memberId&gt;":** the user id and member ids in the zip folder names don't match any `users.json` id, and the member is never the project's member, leader or creator. They might be account- or instance-level ids. Is each project export filtered by that member's visibility (e.g. hidden-from-clients items)? We can't tell from the data.
2. **Trashed items:** `is_trashed` is always false. Were trashed items left out of the export?
3. **`billable_status` values 0–3:** the meaning is undocumented (assumed: 0 = not billable, 1 = billable, 2 = pending payment, 3 = paid).
4. **Time zone** of the invoices' ISO dates and date-only unix fields (`due_on`, `start_on`, `record_date`) is unknown.
5. **Units:** hours for `time_records.value` / estimates, currency for `expenses.value`. `currency_id` has no list in the export.
6. **Unreferenced uploads:** a few files exist in `upload/` and `files_index.json` without any record pointing to them. They may come from deleted items or entities not in the export. The app lists them under **Orphaned files** (see [app.md](app.md)), with the type detected from their content, since no name or type is recorded for them.
7. ~~Inline images~~ **Resolved:** every inline `<img>` with an `object-id` / `attachment-id` refers to an attachment of the same task or comment. The importer rewrites them to local URLs. The remaining images point to external URLs and become placeholders.
8. **teams.json** is empty, so its structure is unknown.
