/** Runtime schemas for every export entity. `satisfies SchemaFor<T>` keeps them in sync with src/types/export.ts. */
import type * as T from "../types/export";
import { any, arr, bool, int, nul, nullable, num, obj, oneOf, or, str, type Schema, type SchemaFor } from "./validate";

const createdBy = { created_on: int, created_by_id: int, created_by_name: str, created_by_email: str };
const updatedBy = { updated_on: int, updated_by_id: int, updated_by_name: str, updated_by_email: str };
const completedBy = { completed_on: int, completed_by_id: int, completed_by_name: str, completed_by_email: str };
const money = { discount_rate: str, subtotal: str, discount: str, tax: str, total: str, balance_due: str, paid_amount: str };
const storedFile = { id: int, name: str, mime_type: str, md5: str, thumbnail_url: str, download_url: str, preview_url: str, size: int, is_trashed: bool, location: str, ...createdBy };

export const lineItem = { id: int, description: str, quantity: str, unit_cost: str, discount_rate: str, subtotal: str, discount: str, first_tax: str, second_tax: str, total: str } satisfies SchemaFor<T.LineItem>;

export const schemas = {
  users: { id: int, type: str, company_id: int, is_archived: bool, is_trashed: bool, first_name: str, last_name: str, title: str, email: str, phone: str, im_type: str, im_handle: str, ...createdBy } satisfies SchemaFor<T.User>,
  companies: { id: int, is_archived: bool, is_trashed: bool, name: str, address: nullable(str), homepage_url: nullable(str), phone: nullable(str), ...createdBy, ...updatedBy } satisfies SchemaFor<T.Company>,
  teams: {} as Schema,
  project_categories: { id: int, name: str } satisfies SchemaFor<T.ProjectCategory>,
  project_labels: { id: int, name: str, color: str } satisfies SchemaFor<T.ProjectLabel>,
  task_labels: { id: int, name: str, color: str, is_global: bool } satisfies SchemaFor<T.TaskLabel>,
  invoices: {
    id: int, number: str, purchase_order_number: nullable(str), company_name: str, company_address: str, project_id: nullable(int),
    last_payment_on: nullable(str), note: str, private_note: str, due_on: str, issued_on: str, sent_on: nullable(str), is_canceled: bool, is_muted: bool,
    hash: str, is_trashed: bool, trashed_on: nullable(int), items: arr(obj(lineItem)), closed_on: int, closed_by_id: int, closed_by_name: str, closed_by_email: str,
    ...money, ...createdBy,
  } satisfies SchemaFor<T.Invoice>,
  estimates: {
    id: int, name: str, company_name: str, company_address: str, note: str, private_note: nullable(str), status: str, recipients: str,
    email_from_name: nullable(str), email_from_email: nullable(str), hash: str, is_trashed: bool, trashed_on: nullable(int), items: arr(obj(lineItem)),
    sent_on: int, sent_by_id: int, sent_by_name: str, sent_by_email: str, ...money, ...createdBy, ...updatedBy,
  } satisfies SchemaFor<T.Estimate>,
  files_index: {} as Schema, // array of strings, validated separately
  project: {
    id: int, name: str, project_number: int, body: nullable(str), body_formatted: str, category_id: int, company_id: int, currency_id: int, label_id: int, leader_id: int,
    email: str, is_trashed: bool, is_completed: bool, is_tracking_enabled: bool, is_client_reporting_enabled: bool,
    member_ids: arr(int), folder_ids: arr(int), notebook_ids: arr(int), task_list_ids: arr(int), task_ids: arr(int), subtask_ids: arr(int), assignee_ids: arr(int),
    discussion_ids: arr(int), file_ids: arr(int), note_ids: arr(int), time_record_ids: arr(int), expense_ids: arr(int), comment_ids: arr(int), reaction_ids: arr(int), attachment_ids: arr(int),
    ...createdBy, ...updatedBy, ...completedBy,
  } satisfies SchemaFor<T.Project>,
  signature: { timestamp: int, changes_since: int, export_routine_version: str } satisfies SchemaFor<T.Signature>,
  task_lists: { id: int, project_id: int, name: str, start_on: int, due_on: int, updated_on: int, position: int, is_trashed: bool, is_completed: bool, ...createdBy, ...completedBy } satisfies SchemaFor<T.TaskList>,
  tasks: {
    id: int, project_id: int, name: str, body: str, body_formatted: str, task_number: int, task_list_id: int, label_ids: arr(int), assignee_ids: arr(int),
    start_on: int, due_on: int, estimate: str, is_important: bool, is_trashed: bool, is_completed: bool, is_hidden_from_clients: bool, position: int, updated_on: int,
    ...createdBy, ...completedBy,
  } satisfies SchemaFor<T.Task>,
  subtasks: { id: int, task_id: int, body: str, assignee_id: nullable(int), delegated_by_id: nullable(int), due_on: int, is_trashed: bool, is_completed: bool, position: int, updated_on: int, ...createdBy, ...completedBy } satisfies SchemaFor<T.Subtask>,
  assignees: { id: int, parent_type: oneOf("Task"), parent_id: int, user_id: int, estimate: num, job_type_id: int, is_split: bool, updated_on: int, ...createdBy } satisfies SchemaFor<T.Assignee>,
  comments: { id: int, parent_type: oneOf("Task", "Discussion", "Note"), parent_id: int, body: str, body_formatted: str, is_trashed: bool, updated_on: int, ...createdBy } satisfies SchemaFor<T.Comment>,
  reactions: { id: int, type: str, parent_type: oneOf("Comment"), parent_id: int, ...createdBy } satisfies SchemaFor<T.Reaction>,
  attachments: { ...storedFile, type: str, parent_type: oneOf("Task", "Comment"), parent_id: int } satisfies SchemaFor<T.Attachment>,
  files: { ...storedFile, type: str, project_id: int, folder_id: int, is_hidden_from_clients: bool, updated_on: int } satisfies SchemaFor<T.ProjectFile>,
  folders: { id: int, type: str, project_id: int, name: str, parent_id: int, is_trashed: bool, updated_on: int, ...createdBy } satisfies SchemaFor<T.Folder>,
  discussions: {
    id: int, project_id: int, name: str, body: str, body_formatted: str, is_trashed: bool, is_archived: bool, archived_on: or(int, nul), archived_by_id: int,
    is_hidden_from_clients: bool, updated_on: int, ...createdBy,
  } satisfies SchemaFor<T.Discussion>,
  notebooks: { id: int, project_id: int, name: str, position: int, is_trashed: bool, updated_on: int, ...createdBy } satisfies SchemaFor<T.Notebook>,
  notes: { id: int, project_id: int, name: str, body: str, body_formatted: str, notebook_id: int, position: int, is_trashed: bool, is_hidden_from_clients: bool, contributors: arr(int), updated_on: int, ...createdBy } satisfies SchemaFor<T.Note>,
  time_records: {
    id: int, parent_type: oneOf("Task", "Project"), parent_id: int, job_type_id: int, record_date: int, value: num, summary: str, billable_status: int,
    user_id: int, user_name: str, user_email: str, is_trashed: bool, updated_on: int, ...createdBy,
  } satisfies SchemaFor<T.TimeRecord>,
  expenses: {
    id: int, parent_type: oneOf("Task", "Project"), parent_id: int, category_id: int, record_date: int, value: num, summary: str, billable_status: int,
    user_id: int, user_name: str, user_email: str, is_trashed: bool, updated_on: int, ...createdBy,
  } satisfies SchemaFor<T.Expense>,
} as const;

export type EntityName = keyof typeof schemas;
export { any };
