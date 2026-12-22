/**
 * Types of an ActiveCollab account export (export_routine_version "1.0"-style, see docs/export-format.md).
 *
 * Derived from quicktype output (`bun run analyze:types`) and refined with the structure report:
 * - Every key was present in every record of the analysed export (no optional keys observed).
 * - `UnixSeconds` fields use 0 for "not set"; `IdRef` fields use 0 for "none".
 * - Money and quantities are decimal strings (keep them as strings; do not use floats).
 * - Fields marked SECRET are excluded from import (scripts/config/secret-fields.json).
 *
 * Runtime validation lives in the importer (Phase 2); these types describe the observed shape only.
 */

/** Seconds since epoch. 0 = not set. */
export type UnixSeconds = number;
/** Calendar date `YYYY-MM-DD`. */
export type IsoDate = string;
/** Date-time `YYYY-MM-DD HH:MM:SS` (invoices.sent_on). */
export type IsoDateTime = string;
/** Decimal number as string, e.g. "1250.00". */
export type Decimal = string;
/** Reference to another record's id. 0 = none. */
export type IdRef = number;
/** Raw HTML from ActiveCollab. Must be sanitized before display. */
export type UnsafeHtml = string;

/** Values of `parent_type` observed in the export. */
export type ParentType = "Task" | "Comment" | "Discussion" | "Note" | "Project";

/**
 * Denormalized identity of the person who did something.
 * When the user no longer exists, `*_by_id` is 0 but name and email are usually still set.
 */
export interface CreatedBy {
  created_on: UnixSeconds;
  created_by_id: IdRef;
  created_by_name: string;
  created_by_email: string;
}
export interface UpdatedBy {
  updated_on: UnixSeconds;
  updated_by_id: IdRef;
  updated_by_name: string;
  updated_by_email: string;
}
export interface CompletedBy {
  completed_on: UnixSeconds;
  completed_by_id: IdRef;
  completed_by_name: string;
  completed_by_email: string;
}

// ─── Top-level files ───────────────────────────────────────────────────────────

/** users.json */
export interface User extends CreatedBy {
  id: number;
  /** Observed: "Owner" | "Member" | "Client". */
  type: string;
  company_id: IdRef;
  is_archived: boolean;
  is_trashed: boolean;
  first_name: string;
  last_name: string;
  title: string;
  email: string;
  phone: string;
  im_type: string;
  im_handle: string;
}

/** companies.json */
export interface Company extends CreatedBy, UpdatedBy {
  id: number;
  is_archived: boolean;
  is_trashed: boolean;
  name: string;
  address: string | null;
  homepage_url: string | null;
  phone: string | null;
}

/** project_categories.json */
export interface ProjectCategory {
  id: number;
  name: string;
}

/** project_labels.json */
export interface ProjectLabel {
  id: number;
  name: string;
  /** CSS color, e.g. "#AABBCC". */
  color: string;
}

/** task_labels.json */
export interface TaskLabel {
  id: number;
  name: string;
  /** CSS color or "". */
  color: string;
  is_global: boolean;
}

/** teams.json: empty in the analysed export, structure unknown. */
export type Team = Record<string, unknown>;

/** Line item of an invoice or estimate. */
export interface LineItem {
  id: number;
  description: string;
  quantity: Decimal;
  unit_cost: Decimal;
  discount_rate: Decimal;
  subtotal: Decimal;
  discount: Decimal;
  first_tax: Decimal;
  second_tax: Decimal;
  total: Decimal;
}

interface MoneyTotals {
  discount_rate: Decimal;
  subtotal: Decimal;
  discount: Decimal;
  tax: Decimal;
  total: Decimal;
  balance_due: Decimal;
  paid_amount: Decimal;
}

/** invoices.json */
export interface Invoice extends CreatedBy, MoneyTotals {
  id: number;
  number: string;
  purchase_order_number: string | null;
  company_name: string;
  company_address: string;
  /** Almost always null. 0 also observed. */
  project_id: IdRef | null;
  last_payment_on: IsoDate | null;
  note: string;
  private_note: string;
  due_on: IsoDate;
  issued_on: IsoDate;
  sent_on: IsoDateTime | null;
  is_canceled: boolean;
  is_muted: boolean;
  /** SECRET: public access hash. Excluded from import. */
  hash: string;
  is_trashed: boolean;
  /** Always null in the analysed export. */
  trashed_on: UnixSeconds | null;
  items: LineItem[];
  closed_on: UnixSeconds;
  closed_by_id: IdRef;
  closed_by_name: string;
  closed_by_email: string;
}

/** estimates.json */
export interface Estimate extends CreatedBy, UpdatedBy, MoneyTotals {
  id: number;
  name: string;
  company_name: string;
  company_address: string;
  note: string;
  private_note: string | null;
  /** Observed: "draft" | "won" | "lost". */
  status: string;
  recipients: string;
  email_from_name: string | null;
  email_from_email: string | null;
  /** SECRET: public access hash. Excluded from import. */
  hash: string;
  is_trashed: boolean;
  /** Always null in the analysed export. */
  trashed_on: UnixSeconds | null;
  items: LineItem[];
  sent_on: UnixSeconds;
  sent_by_id: IdRef;
  sent_by_name: string;
  sent_by_email: string;
}

/** upload/files_index.json: paths relative to upload/, e.g. "2019-04/<hash>.png". */
export type FilesIndex = string[];

// ─── Per project: projects/<slug>-<projectId>/<userId>-project-<projectId>-for-member-<memberId>/ ───

/** project.json (single object). */
export interface Project extends CreatedBy, UpdatedBy, CompletedBy {
  id: number;
  name: string;
  project_number: number;
  body: string | null;
  body_formatted: string;
  category_id: IdRef;
  company_id: IdRef;
  /** No currency list in the export. */
  currency_id: number;
  label_id: IdRef;
  leader_id: IdRef;
  /** Project's inbound email address in ActiveCollab. */
  email: string;
  is_trashed: boolean;
  is_completed: boolean;
  is_tracking_enabled: boolean;
  is_client_reporting_enabled: boolean;
  member_ids: number[];
  folder_ids: number[];
  notebook_ids: number[];
  task_list_ids: number[];
  task_ids: number[];
  subtask_ids: number[];
  assignee_ids: number[];
  discussion_ids: number[];
  file_ids: number[];
  note_ids: number[];
  time_record_ids: number[];
  expense_ids: number[];
  comment_ids: number[];
  reaction_ids: number[];
  attachment_ids: number[];
}

/** signature.json (single object). */
export interface Signature {
  timestamp: UnixSeconds;
  changes_since: UnixSeconds;
  export_routine_version: string;
}

/** task_lists.json */
export interface TaskList extends CreatedBy, CompletedBy {
  id: number;
  project_id: number;
  name: string;
  start_on: UnixSeconds;
  due_on: UnixSeconds;
  updated_on: UnixSeconds;
  position: number;
  is_trashed: boolean;
  is_completed: boolean;
}

/** tasks.json */
export interface Task extends CreatedBy, CompletedBy {
  id: number;
  project_id: number;
  /** May contain HTML: sanitize. */
  name: string;
  body: UnsafeHtml;
  body_formatted: UnsafeHtml;
  task_number: number;
  /** Can belong to a task list of another project (tasks moved between projects). */
  task_list_id: number;
  label_ids: number[];
  /** User ids. */
  assignee_ids: number[];
  start_on: UnixSeconds;
  due_on: UnixSeconds;
  /** Hours as decimal string. */
  estimate: Decimal;
  is_important: boolean;
  is_trashed: boolean;
  is_completed: boolean;
  is_hidden_from_clients: boolean;
  position: number;
  updated_on: UnixSeconds;
}

/** subtasks.json */
export interface Subtask extends CreatedBy, CompletedBy {
  id: number;
  task_id: number;
  body: string;
  assignee_id: IdRef | null;
  delegated_by_id: IdRef | null;
  due_on: UnixSeconds;
  is_trashed: boolean;
  is_completed: boolean;
  position: number;
  updated_on: UnixSeconds;
}

/** assignees.json: task assignment with estimate. */
export interface Assignee extends CreatedBy {
  id: number;
  parent_type: "Task";
  parent_id: number;
  user_id: number;
  /** Hours. */
  estimate: number;
  job_type_id: IdRef;
  is_split: boolean;
  updated_on: UnixSeconds;
}

/** comments.json */
export interface Comment extends CreatedBy {
  id: number;
  parent_type: "Task" | "Discussion" | "Note";
  parent_id: number;
  body: UnsafeHtml;
  body_formatted: UnsafeHtml;
  is_trashed: boolean;
  updated_on: UnixSeconds;
}

/** reactions.json */
export interface Reaction extends CreatedBy {
  id: number;
  /** Observed: ThumbsUpReaction, HeartReaction, ApplauseReaction, PartyReaction, SmileReaction. */
  type: string;
  parent_type: "Comment";
  parent_id: number;
}

/** Fields shared by attachments and project files (both stored in upload/). */
interface StoredFile extends CreatedBy {
  id: number;
  name: string;
  mime_type: string;
  md5: string;
  /** SECRET: hosted URL of the retired instance. Excluded from import. */
  thumbnail_url: string;
  /** SECRET: hosted URL of the retired instance. Excluded from import. */
  download_url: string;
  /** SECRET: hosted URL of the retired instance. Excluded from import. */
  preview_url: string;
  size: number;
  is_trashed: boolean;
  /** Path relative to upload/; equals an entry of files_index.json. */
  location: string;
}

/** attachments.json */
export interface Attachment extends StoredFile {
  /** Observed: "WarehouseAttachment". */
  type: string;
  parent_type: "Task" | "Comment";
  parent_id: number;
}

/** files.json: files uploaded to the project's Files section. */
export interface ProjectFile extends StoredFile {
  /** Observed: "WarehouseFile". */
  type: string;
  project_id: number;
  /** Always 0 in the analysed export (root folder). */
  folder_id: IdRef;
  is_hidden_from_clients: boolean;
  updated_on: UnixSeconds;
}

/** folders.json: only root folders observed. */
export interface Folder extends CreatedBy {
  id: number;
  /** Observed: "ActiveCollab\\Module\\System\\Model\\Folder\\RootFolder". */
  type: string;
  project_id: number;
  name: string;
  parent_id: IdRef;
  is_trashed: boolean;
  updated_on: UnixSeconds;
}

/** discussions.json */
export interface Discussion extends CreatedBy {
  id: number;
  project_id: number;
  name: string;
  body: UnsafeHtml;
  body_formatted: UnsafeHtml;
  is_trashed: boolean;
  is_archived: boolean;
  /** Always null in the analysed export. */
  archived_on: UnixSeconds | null;
  archived_by_id: IdRef;
  is_hidden_from_clients: boolean;
  updated_on: UnixSeconds;
}

/** notebooks.json */
export interface Notebook extends CreatedBy {
  id: number;
  project_id: number;
  name: string;
  position: number;
  is_trashed: boolean;
  updated_on: UnixSeconds;
}

/** notes.json */
export interface Note extends CreatedBy {
  id: number;
  project_id: number;
  name: string;
  body: UnsafeHtml;
  body_formatted: UnsafeHtml;
  notebook_id: IdRef;
  position: number;
  is_trashed: boolean;
  is_hidden_from_clients: boolean;
  /** User ids (0 = former user). */
  contributors: number[];
  updated_on: UnixSeconds;
}

interface Tracked extends CreatedBy {
  id: number;
  parent_type: "Task" | "Project";
  parent_id: number;
  record_date: UnixSeconds;
  summary: string;
  /** Observed 0..3. Meaning not documented (see docs/export-format.md). */
  billable_status: number;
  user_id: IdRef;
  user_name: string;
  user_email: string;
  is_trashed: boolean;
  updated_on: UnixSeconds;
}

/** time_records.json */
export interface TimeRecord extends Tracked {
  job_type_id: number;
  /** Hours. */
  value: number;
}

/** expenses.json */
export interface Expense extends Tracked {
  category_id: number;
  /** Amount in the project currency. */
  value: number;
}

/** Files of one project folder, by file name. */
export interface ProjectFiles {
  "project.json": Project;
  "signature.json": Signature;
  "task_lists.json": TaskList[];
  "tasks.json": Task[];
  "subtasks.json": Subtask[];
  "assignees.json": Assignee[];
  "comments.json": Comment[];
  "reactions.json": Reaction[];
  "attachments.json": Attachment[];
  "files.json": ProjectFile[];
  "folders.json": Folder[];
  "discussions.json": Discussion[];
  "notebooks.json": Notebook[];
  "notes.json": Note[];
  "time_records.json": TimeRecord[];
  "expenses.json": Expense[];
}

/** Top-level files of an export, by file name. */
export interface TopLevelFiles {
  "users.json": User[];
  "companies.json": Company[];
  "teams.json": Team[];
  "project_categories.json": ProjectCategory[];
  "project_labels.json": ProjectLabel[];
  "task_labels.json": TaskLabel[];
  "invoices.json": Invoice[];
  "estimates.json": Estimate[];
}
