/**
 * Generate a small, fully invented sample export with the same structure as a real one.
 * Deterministic (same output on every run). Used for development, tests and screenshots.
 *
 *   bun run sample [--out <dir>]     (default: sample-export/, git-ignored)
 *
 * Contains the edge cases seen in real data: former users (id 0 with name/email), a task whose task list
 * belongs to another project, HTML in task names, unsafe HTML in bodies, inline images, external images,
 * an unreferenced upload, a file without extension, invoices with ISO dates, and a completed project.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { REPO_ROOT } from "../src/lib/export-dir";
import type * as T from "../src/types/export";

const MARKER = ".sample-export";
const BASE = Date.UTC(2019, 0, 7, 9, 0, 0) / 1000;
const DAY = 86400;
const at = (days: number, hours = 0) => BASE + days * DAY + hours * 3600;

// ─── People ────────────────────────────────────────────────────────────────────

const people = [
  { id: 1, first: "Ada", last: "Example", email: "ada@example.test", type: "Owner", company: 1 },
  { id: 2, first: "Ben", last: "Sample", email: "ben@example.test", type: "Member", company: 1 },
  { id: 3, first: "Cleo", last: "Muster", email: "cleo@example.test", type: "Member", company: 1 },
  { id: 4, first: "Dev", last: "Placeholder", email: "dev@example.test", type: "Member", company: 1 },
  { id: 5, first: "Eve", last: "Client", email: "eve@client.example", type: "Client", company: 2 },
] as const;
/** Deleted users: referenced with id 0, only name/email remain. */
const former = [
  { name: "Finn Former", email: "finn.former@example.test" },
  { name: "Gia Gone", email: "gia@old-agency.example" },
];
type Person = (typeof people)[number];
const P = (id: 1 | 2 | 3 | 4 | 5): Person => people.find((p) => p.id === id)!;
const nameOf = (p: Person) => `${p.first} ${p.last}`;

/** `prefix_on`, `prefix_by_id`, `prefix_by_name`, `prefix_by_email` for a person (or a former user). */
function by(person: Person | (typeof former)[number] | null, on: number) {
  if (person === null) return { on: 0, id: 0, name: "", email: "" };
  if ("id" in person) return { on, id: person.id, name: nameOf(person), email: person.email };
  return { on, id: 0, name: person.name, email: person.email };
}
const created = (p: Parameters<typeof by>[0], on: number): T.CreatedBy => {
  const b = by(p, on);
  return { created_on: b.on, created_by_id: b.id, created_by_name: b.name, created_by_email: b.email };
};
const updated = (p: Parameters<typeof by>[0], on: number): T.UpdatedBy => {
  const b = by(p, on);
  return { updated_on: b.on, updated_by_id: b.id, updated_by_name: b.name, updated_by_email: b.email };
};
const completed = (p: Parameters<typeof by>[0], on: number): T.CompletedBy => {
  const b = by(p, on);
  return { completed_on: b.on, completed_by_id: b.id, completed_by_name: b.name, completed_by_email: b.email };
};

// ─── Upload files ──────────────────────────────────────────────────────────────

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
/** A small solid-color PNG. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** A minimal one-page PDF with a line of text. */
function pdf(text: string): Buffer {
  const content = `BT /F1 24 Tf 72 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

interface Upload {
  location: string;
  bytes: Buffer;
  md5: string;
}
const uploads: Upload[] = [];
function upload(month: string, ext: string, bytes: Buffer): Upload {
  const name = createHash("sha512").update(bytes).update(String(uploads.length)).digest("hex");
  const u = { location: `${month}/${name}${ext ? `.${ext}` : ""}`, bytes, md5: createHash("md5").update(bytes).digest("hex") };
  uploads.push(u);
  return u;
}

const HOST = "https://sample-instance.example.invalid";
function stored(id: number, kind: "attachments" | "files", name: string, mime: string, u: Upload, who: Parameters<typeof by>[0], on: number) {
  return {
    id,
    name,
    mime_type: mime,
    md5: u.md5,
    thumbnail_url: `${HOST}/proxy.php?proxy=thumbnail&id=${id}&kind=${kind}`,
    download_url: `${HOST}/api/v1/${kind}/${id}/download?force=1&intent=sample-token-${id}`,
    preview_url: `${HOST}/api/v1/${kind}/${id}/preview?intent=sample-token-${id}`,
    size: u.bytes.length,
    is_trashed: false,
    location: u.location,
    ...created(who, on),
  };
}

// ─── Account-wide files ────────────────────────────────────────────────────────

const users: T.User[] = people.map((p, i) => ({
  id: p.id,
  type: p.type,
  company_id: p.company,
  is_archived: false,
  is_trashed: false,
  first_name: p.first,
  last_name: p.last,
  title: i === 0 ? "CEO" : "",
  email: p.email,
  phone: i === 1 ? "+00 000 0000000" : "",
  im_type: i === 2 ? "Skype" : "",
  im_handle: i === 2 ? "cleo.sample" : "",
  ...created(P(1), at(i)),
}));

const companies: T.Company[] = [
  { id: 1, is_archived: false, is_trashed: false, name: "Sample Studio Ltd", address: "1 Example Street\n00000 Sampletown", homepage_url: "https://studio.example.test", phone: null, ...created(null, 0), ...updated(P(1), at(2)) },
  { id: 2, is_archived: false, is_trashed: false, name: "Client Corp Example", address: "Testweg 2\n11111 Musterstadt", homepage_url: null, phone: "+00 111 1111111", ...created(P(1), at(3)), ...updated(null, at(3)) },
  { id: 3, is_archived: true, is_trashed: false, name: "Archived Partner Example", address: null, homepage_url: null, phone: null, ...created(P(2), at(4)), ...updated(null, at(4)) },
];

const projectCategories: T.ProjectCategory[] = [
  { id: 1, name: "Design" },
  { id: 2, name: "Development" },
];
const projectLabels: T.ProjectLabel[] = [
  { id: 1, name: "Active", color: "#4CAF50" },
  { id: 2, name: "On hold", color: "#FF9800" },
];
const taskLabels: T.TaskLabel[] = [
  { id: 1, name: "Bug", color: "#F44336", is_global: true },
  { id: 2, name: "Feature", color: "#2196F3", is_global: true },
  { id: 3, name: "Waiting", color: "", is_global: false },
];

function items(n: number, seed: number): T.LineItem[] {
  return Array.from({ length: n }, (_, i) => {
    const qty = (i % 3) + 1;
    const cost = 100 + ((seed * 37 + i * 53) % 400);
    const sub = (qty * cost).toFixed(2);
    const tax = (qty * cost * 0.19).toFixed(2);
    return {
      id: seed * 10 + i + 1,
      description: i === 1 ? "Design work<br>incl. two revision rounds" : `Sample service ${i + 1}`,
      quantity: qty.toFixed(2),
      unit_cost: cost.toFixed(2),
      discount_rate: "0.00",
      subtotal: sub,
      discount: "0.00",
      first_tax: tax,
      second_tax: "0.00",
      total: (Number(sub) + Number(tax)).toFixed(2),
    };
  });
}
const totals = (it: T.LineItem[], paid: boolean) => {
  const subtotal = it.reduce((s, x) => s + Number(x.subtotal), 0);
  const tax = it.reduce((s, x) => s + Number(x.first_tax), 0);
  const total = (subtotal + tax).toFixed(2);
  return { discount_rate: "0.00", subtotal: subtotal.toFixed(2), discount: "0.00", tax: tax.toFixed(2), total, balance_due: paid ? "0.00" : total, paid_amount: paid ? total : "0.00" };
};

const invoices: T.Invoice[] = [1, 2, 3].map((n) => {
  const it = items(n + 1, n);
  const paid = n !== 3;
  return {
    id: n,
    number: `2019-00${n}`,
    purchase_order_number: n === 2 ? "PO-SAMPLE-7" : "",
    company_name: "Client Corp Example",
    company_address: "Testweg 2\n11111 Musterstadt",
    project_id: n === 1 ? 101 : null,
    last_payment_on: paid ? `2019-0${n + 2}-15` : null,
    note: n === 1 ? "Thank you for the sample business." : "",
    private_note: "",
    due_on: `2019-0${n + 2}-01`,
    issued_on: `2019-0${n + 1}-01`,
    sent_on: n === 3 ? null : `2019-0${n + 1}-01 10:00:00`,
    is_canceled: false,
    is_muted: false,
    hash: `samplehash${n}0123456789abcdef0123456789`,
    is_trashed: false,
    trashed_on: null,
    items: it,
    ...totals(it, paid),
    ...created(n === 2 ? former[0]! : P(1), at(30 * n)),
    closed_on: paid ? at(30 * n + 40) : 0,
    closed_by_id: paid ? 1 : 0,
    closed_by_name: paid ? nameOf(P(1)) : "",
    closed_by_email: paid ? P(1).email : "",
  };
});

const estimates: T.Estimate[] = (["draft", "won", "lost"] as const).map((status, i) => {
  const it = items(2 + i, 10 + i);
  return {
    id: i + 1,
    name: `Sample estimate ${i + 1}`,
    company_name: "Client Corp Example",
    company_address: "Testweg 2\n11111 Musterstadt",
    note: i === 1 ? "Valid for 30 days." : "",
    private_note: i === 0 ? "" : null,
    status,
    recipients: i === 1 ? "Eve Client <eve@client.example>" : "",
    email_from_name: i === 1 ? nameOf(P(1)) : null,
    email_from_email: i === 1 ? P(1).email : null,
    hash: `sampleestimatehash${i}abcdef0123456789`,
    is_trashed: false,
    trashed_on: null,
    items: it,
    ...totals(it, false),
    ...created(P(1), at(10 + i)),
    ...updated(null, at(10 + i)),
    sent_on: i === 1 ? at(12) : 0,
    sent_by_id: i === 1 ? 1 : 0,
    sent_by_name: i === 1 ? nameOf(P(1)) : "",
    sent_by_email: i === 1 ? P(1).email : "",
  };
});

// ─── Projects ──────────────────────────────────────────────────────────────────

interface ProjectSpec {
  id: number;
  slug: string;
  name: string;
  member: number;
  completed?: boolean;
}
const projectSpecs: ProjectSpec[] = [
  { id: 101, slug: "website-refresh-sample", name: "Website refresh (sample)", member: 9001 },
  { id: 102, slug: "spring-campaign-2024", name: "Spring campaign 2024", member: 9002 },
  { id: 103, slug: "archived-brochure", name: "Brochure — completed", member: 9001, completed: true },
];

let nextId = 1000;
const id = () => nextId++;

interface Bundle {
  spec: ProjectSpec;
  project: T.Project;
  files: Omit<T.ProjectFiles, "project.json">;
}

function buildProject(spec: ProjectSpec, crossListId: number | null): Bundle {
  const pid = spec.id;
  const m = pid - 100; // 1..3
  const month = `2019-0${m}`;
  const taskLists: T.TaskList[] = [];
  const tasks: T.Task[] = [];
  const subtasks: T.Subtask[] = [];
  const assignees: T.Assignee[] = [];
  const comments: T.Comment[] = [];
  const reactions: T.Reaction[] = [];
  const attachments: T.Attachment[] = [];
  const timeRecords: T.TimeRecord[] = [];
  const expenses: T.Expense[] = [];

  const listNames = ["Backlog", "In progress", "Done"];
  for (const [i, name] of listNames.entries()) {
    const done = spec.completed || i === 2;
    taskLists.push({
      id: id(),
      project_id: pid,
      name,
      start_on: i === 1 ? at(m * 20) : 0,
      due_on: i === 1 ? at(m * 20 + 14) : 0,
      updated_on: at(m * 20 + 30),
      position: i + 1,
      is_trashed: false,
      is_completed: done,
      ...created(P(1), at(m * 20)),
      ...completed(done ? P(2) : null, at(m * 20 + 30)),
    });
  }

  const taskTitles = [
    "Collect requirements",
    "Draft homepage layout",
    "Fix contact form <svg onload=alert(1)> validation",
    "Prepare Grüße & café copy — 日本語 test",
    "Review with client",
    "Old task from former colleague",
  ];
  taskTitles.forEach((title, i) => {
    const tid = id();
    const list = taskLists[i % 3]!;
    const isDone = spec.completed || list.name === "Done";
    const creator = i === 5 ? former[0]! : P(((i % 4) + 1) as 1 | 2 | 3 | 4);
    const assigneeIds = i % 3 === 0 ? [] : [((i % 4) + 1) as number];
    // First task of the second project points to a task list of the first project (moved task).
    const taskListId = crossListId !== null && i === 0 ? crossListId : list.id;

    // Inline image attachment (added below) is referenced in the body.
    const imgAttachmentId = i === 1 ? id() : null;
    const bodyRaw =
      i === 0
        ? ""
        : i === 1
          ? `<p>Layout draft attached:</p><p><img src="${HOST}/proxy.php?id=${imgAttachmentId}" object-id="${imgAttachmentId}" image-type="attachment" intent="x" alt="layout.png"></p><p>Ping <span class="mention" data-user-id="2">@Ben</span></p>`
          : i === 2
            ? `<p onclick="steal()">Repro steps:</p><script>alert("xss")</script><ol><li>Open <a href="javascript:alert(1)">the form</a></li><li>See <a href="https://example.test/docs?a=1&amp;b=2">docs</a></li></ol><style>body{display:none}</style><img src="https://tracker.example.invalid/pixel.gif" onerror="alert(2)">`
            : i === 3
              ? `<table><tr><th>Locale</th><th>Text</th></tr><tr><td>de</td><td>Grüße aus Musterstadt</td></tr><tr><td colspan="2" style="color:red">日本語のテキスト</td></tr></table><pre><code>const x = "&lt;b&gt;";</code></pre>`
              : `<p>Plain paragraph with <strong>bold</strong> and <em>emphasis</em>.</p><!-- hidden comment --><iframe src="https://example.invalid"></iframe>`;
    const bodyFormatted = bodyRaw.replace(/object-id=/g, "attachment-id=").replace(/<a href="(https:[^"]+)">/g, '<a href="$1" target="_blank" rel="noopener noreferrer">');

    tasks.push({
      id: tid,
      project_id: pid,
      name: title,
      body: bodyRaw,
      body_formatted: bodyFormatted,
      task_number: i + 1,
      task_list_id: taskListId,
      label_ids: i % 2 ? [1] : i === 4 ? [2, 3] : [],
      assignee_ids: assigneeIds,
      start_on: i === 4 ? at(m * 20 + 3) : 0,
      due_on: i === 4 ? at(m * 20 + 10) : 0,
      estimate: i === 4 ? "4.50" : "0.00",
      is_important: i === 2,
      is_trashed: false,
      is_completed: isDone,
      is_hidden_from_clients: i === 5,
      position: i,
      updated_on: at(m * 20 + i + 5),
      ...created(creator, at(m * 20 + i)),
      ...completed(isDone ? (i === 5 ? former[1]! : P(2)) : null, at(m * 20 + i + 4)),
    });
    for (const u of assigneeIds)
      assignees.push({ id: id(), parent_type: "Task", parent_id: tid, user_id: u, estimate: i === 4 ? 4.5 : 0, job_type_id: i === 4 ? 1 : 0, is_split: false, updated_on: at(m * 20 + i), ...created(P(1), at(m * 20 + i)) });

    if (imgAttachmentId !== null) {
      const u = upload(month, "png", png(64, 40, [40 + m * 50, 120, 200]));
      attachments.push({ ...stored(imgAttachmentId, "attachments", "layout.png", "image/png", u, P(3), at(m * 20 + 1)), type: "WarehouseAttachment", parent_type: "Task", parent_id: tid });
    }
    if (i === 4) {
      const u = upload(month, "pdf", pdf(`Sample brief for project ${pid}`));
      attachments.push({ ...stored(id(), "attachments", "Client brief (sample).pdf", "application/pdf", u, P(5), at(m * 20 + 4)), type: "WarehouseAttachment", parent_type: "Task", parent_id: tid });
    }
    if (i === 1 || i === 4) {
      subtasks.push({ id: id(), task_id: tid, body: "Check mobile breakpoints", assignee_id: 3, delegated_by_id: 1, due_on: 0, is_trashed: false, is_completed: true, position: 1, updated_on: at(m * 20 + 6), ...created(P(1), at(m * 20 + 2)), ...completed(P(3), at(m * 20 + 6)) });
      subtasks.push({ id: id(), task_id: tid, body: "Ask client for logo files", assignee_id: null, delegated_by_id: null, due_on: 0, is_trashed: false, is_completed: false, position: 2, updated_on: at(m * 20 + 6), ...created(former[1]!, at(m * 20 + 2)), ...completed(null, 0) });
    }

    // Comments
    const nComments = i === 0 ? 0 : (i % 3) + 1;
    for (let c = 0; c < nComments; c++) {
      const cid = id();
      const author = c === 2 ? former[0]! : P(((c + i) % 5 + 1) as 1 | 2 | 3 | 4 | 5);
      let body = c === 0 ? `<p>Looks good to me. See <a href="https://example.test/ref-${tid}">reference</a>.</p>` : c === 1 ? "Plain text comment without markup." : "<p>Handing over before I leave.<br>Notes are in the brief.</p>";
      if (i === 3 && c === 0) {
        const aid = id();
        const u = upload(month, "jpeg", png(32, 32, [220, 180, 60]));
        attachments.push({ ...stored(aid, "attachments", "photo.jpeg", "image/png", u, author, at(m * 20 + i + 1)), type: "WarehouseAttachment", parent_type: "Comment", parent_id: cid });
        body += `<p><img src="${HOST}/proxy.php?id=${aid}" object-id="${aid}" image-type="attachment" alt="photo.jpeg"></p>`;
      }
      comments.push({ id: cid, parent_type: "Task", parent_id: tid, body, body_formatted: body.replace(/object-id=/g, "attachment-id="), is_trashed: false, updated_on: at(m * 20 + i + c + 1), ...created(author, at(m * 20 + i + c + 1)) });
      if (c === 0) reactions.push({ id: id(), type: i % 2 ? "ThumbsUpReaction" : "HeartReaction", parent_type: "Comment", parent_id: cid, ...created(P(2), at(m * 20 + i + c + 2)) });
    }

    // Time records
    for (let r = 0; r < 2; r++) {
      const user = r === 1 && i === 5 ? former[1]! : P(((i + r) % 4 + 1) as 1 | 2 | 3 | 4);
      const b = by(user, 0);
      timeRecords.push({
        id: id(),
        parent_type: "Task",
        parent_id: tid,
        job_type_id: 1,
        record_date: at(m * 20 + i + r),
        value: [0.25, 1, 1.5, 2.75][(i + r) % 4]!,
        summary: r === 0 ? "" : "Worked on sample task",
        billable_status: (i + r) % 4,
        user_id: b.id,
        user_name: b.name,
        user_email: b.email,
        is_trashed: false,
        updated_on: at(m * 20 + i + r),
        ...created(user, at(m * 20 + i + r)),
      });
    }
  });

  // Project-level time record and expenses
  const pb = by(P(1), 0);
  timeRecords.push({ id: id(), parent_type: "Project", parent_id: pid, job_type_id: 2, record_date: at(m * 20 + 9), value: 3, summary: "Project management", billable_status: 1, user_id: pb.id, user_name: pb.name, user_email: pb.email, is_trashed: false, updated_on: at(m * 20 + 9), ...created(P(1), at(m * 20 + 9)) });
  expenses.push({ id: id(), parent_type: "Project", parent_id: pid, category_id: 1, record_date: at(m * 20 + 8), value: 49.9, summary: "Stock photo license", billable_status: 1, user_id: pb.id, user_name: pb.name, user_email: pb.email, is_trashed: false, updated_on: at(m * 20 + 8), ...created(P(1), at(m * 20 + 8)) });
  if (m === 1) expenses.push({ id: id(), parent_type: "Task", parent_id: tasks[1]!.id, category_id: 2, record_date: at(m * 20 + 8), value: 12, summary: "", billable_status: 3, user_id: 2, user_name: nameOf(P(2)), user_email: P(2).email, is_trashed: false, updated_on: at(m * 20 + 8), ...created(P(2), at(m * 20 + 8)) });

  // Folder, files, discussions, notebooks, notes
  const folder: T.Folder = { id: id(), type: "ActiveCollab\\Module\\System\\Model\\Folder\\RootFolder", project_id: pid, name: "", parent_id: 0, is_trashed: false, updated_on: at(m * 20), ...created(P(1), at(m * 20)) };
  const files: T.ProjectFile[] = [];
  if (m !== 3) {
    const u1 = upload(month, "pdf", pdf(`Contract draft ${pid}`));
    files.push({ ...stored(id(), "files", "Contract draft (sample).pdf", "application/pdf", u1, P(1), at(m * 20 + 2)), type: "WarehouseFile", project_id: pid, folder_id: 0, is_hidden_from_clients: false, updated_on: at(m * 20 + 2) });
    const u2 = upload(month, "", Buffer.from("Plain text file without extension.\nInvented sample content.\n"));
    files.push({ ...stored(id(), "files", "README", "text/plain", u2, former[0]!, at(m * 20 + 3)), type: "WarehouseFile", project_id: pid, folder_id: 0, is_hidden_from_clients: true, updated_on: at(m * 20 + 3) });
  }

  const discussions: T.Discussion[] = [];
  const notebooks: T.Notebook[] = [];
  const notes: T.Note[] = [];
  if (m === 1) {
    const did = id();
    discussions.push({ id: did, project_id: pid, name: "Kick-off questions", body: `<p>Agenda:</p><ul><li>Scope</li><li>Timeline</li></ul><p><a href="mailto:eve@client.example">Mail Eve</a></p>`, body_formatted: `<p>Agenda:</p><ul><li>Scope</li><li>Timeline</li></ul><p><a href="mailto:eve@client.example">Mail Eve</a></p>`, is_trashed: false, is_archived: false, archived_on: null, archived_by_id: 0, is_hidden_from_clients: false, updated_on: at(25), ...created(P(1), at(21)) });
    comments.push({ id: id(), parent_type: "Discussion", parent_id: did, body: "Scope is fine for us.", body_formatted: "Scope is fine for us.", is_trashed: false, updated_on: at(22), ...created(P(5), at(22)) });
    const nb = id();
    notebooks.push({ id: nb, project_id: pid, name: "", position: 1, is_trashed: false, updated_on: at(23), ...created(P(1), at(21)) });
    const n1 = id();
    notes.push({ id: n1, project_id: pid, name: "Brand guidelines", body: `<h1>Colors</h1><p>Primary: <span style="color:#336">navy</span></p><div>Fonts: <strong>Sample Sans</strong></div>`, body_formatted: `<h1>Colors</h1><p>Primary: <span style="color:#336">navy</span></p><div>Fonts: <strong>Sample Sans</strong></div>`, notebook_id: nb, position: 1, is_trashed: false, is_hidden_from_clients: false, contributors: [1, 3], updated_on: at(24), ...created(P(3), at(22)) });
    notes.push({ id: id(), project_id: pid, name: "Meeting minutes", body: "<p>Decided on two revision rounds.</p>", body_formatted: "<p>Decided on two revision rounds.</p>", notebook_id: 0, position: 0, is_trashed: false, is_hidden_from_clients: true, contributors: [0, 2], updated_on: at(26), ...created(former[1]!, at(26)) });
    comments.push({ id: id(), parent_type: "Note", parent_id: n1, body: "<p>Added the font license.</p>", body_formatted: "<p>Added the font license.</p>", is_trashed: false, updated_on: at(27), ...created(P(3), at(27)) });
  }

  const members = m === 3 ? [1, 2] : [1, 2, 3, 5];
  const project: T.Project = {
    id: pid,
    name: spec.name,
    project_number: m,
    body: m === 2 ? null : "",
    body_formatted: m === 1 ? "Refresh of the sample website." : "",
    category_id: m === 3 ? 0 : m,
    company_id: m === 3 ? 1 : 2,
    currency_id: 1,
    label_id: m === 2 ? 2 : m === 1 ? 1 : 0,
    leader_id: m === 3 ? 0 : 1,
    email: `inbox+sample-${pid}@sample-instance.example.invalid`,
    is_trashed: false,
    is_completed: !!spec.completed,
    is_tracking_enabled: true,
    is_client_reporting_enabled: m === 1,
    ...created(P(1), at(m * 20)),
    ...updated(P(1), at(m * 20 + 40)),
    ...completed(spec.completed ? P(1) : null, at(m * 20 + 45)),
    member_ids: members,
    folder_ids: [folder.id],
    notebook_ids: notebooks.map((x) => x.id),
    task_list_ids: taskLists.map((x) => x.id),
    task_ids: tasks.map((x) => x.id),
    subtask_ids: subtasks.map((x) => x.id),
    assignee_ids: assignees.map((x) => x.id),
    discussion_ids: discussions.map((x) => x.id),
    file_ids: files.map((x) => x.id),
    note_ids: notes.map((x) => x.id),
    time_record_ids: timeRecords.map((x) => x.id),
    expense_ids: expenses.map((x) => x.id),
    comment_ids: comments.map((x) => x.id),
    reaction_ids: reactions.map((x) => x.id),
    attachment_ids: attachments.map((x) => x.id),
  };
  return {
    spec,
    project,
    files: {
      "signature.json": { timestamp: at(2900), changes_since: 0, export_routine_version: "1.0" },
      "task_lists.json": taskLists,
      "tasks.json": tasks,
      "subtasks.json": subtasks,
      "assignees.json": assignees,
      "comments.json": comments,
      "reactions.json": reactions,
      "attachments.json": attachments,
      "files.json": files,
      "folders.json": [folder],
      "discussions.json": discussions,
      "notebooks.json": notebooks,
      "notes.json": notes,
      "time_records.json": timeRecords,
      "expenses.json": expenses,
    },
  };
}

// ─── Write ─────────────────────────────────────────────────────────────────────

export function makeSampleExport(outDir: string): string {
  outDir = resolve(outDir);
  if (existsSync(outDir)) {
    if (!existsSync(join(outDir, MARKER))) throw new Error(`refusing to replace ${outDir}: not a sample export (no ${MARKER})`);
    rmSync(outDir, { recursive: true, force: true });
  }
  nextId = 1000;
  uploads.length = 0;
  mkdirSync(join(outDir, "projects"), { recursive: true });
  writeFileSync(join(outDir, MARKER), "Invented sample data generated by scripts/make-sample-export.ts\n");

  const top: T.TopLevelFiles = {
    "users.json": users,
    "companies.json": companies,
    "teams.json": [],
    "project_categories.json": projectCategories,
    "project_labels.json": projectLabels,
    "task_labels.json": taskLabels,
    "invoices.json": invoices,
    "estimates.json": estimates,
  };
  for (const [f, v] of Object.entries(top)) writeFileSync(join(outDir, f), JSON.stringify(v));

  const first = buildProject(projectSpecs[0]!, null);
  const crossList = first.files["task_lists.json"][0]!.id;
  const bundles = [first, buildProject(projectSpecs[1]!, crossList), buildProject(projectSpecs[2]!, null)];

  const work = mkdtempSync(join(tmpdir(), "ac-sample-"));
  try {
    for (const b of bundles) {
      const inner = `7-project-${b.spec.id}-for-member-${b.spec.member}`;
      mkdirSync(join(work, inner));
      writeFileSync(join(work, inner, "project.json"), JSON.stringify(b.project));
      for (const [f, v] of Object.entries(b.files)) writeFileSync(join(work, inner, f), JSON.stringify(v));
      const zip = join(outDir, "projects", `${b.spec.slug}-${b.spec.id}.zip`);
      const r = Bun.spawnSync(["zip", "-qrX", zip, inner], { cwd: work });
      if (r.exitCode !== 0) throw new Error("zip failed");
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // Uploads that no record references (orphaned files), like in real exports: one in the index and on disk,
  // one on disk but not in the index, one in the index but missing from disk.
  upload("2019-04", "png", png(16, 16, [10, 10, 10]));
  const notIndexed = upload("2019-05", "pdf", pdf("Orphaned sample brief"));
  const notOnDisk = upload("2019-06", "txt", Buffer.from("Never written.\n"));
  for (const u of uploads) {
    if (u === notOnDisk) continue;
    mkdirSync(join(outDir, "upload", u.location.split("/")[0]!), { recursive: true });
    writeFileSync(join(outDir, "upload", u.location), u.bytes);
  }
  writeFileSync(join(outDir, "upload", "files_index.json"), JSON.stringify(uploads.filter((u) => u !== notIndexed).map((u) => u.location)));
  return outDir;
}

if (import.meta.main) {
  const i = process.argv.indexOf("--out");
  const out = makeSampleExport(i >= 0 ? process.argv[i + 1]! : join(REPO_ROOT, "sample-export"));
  console.log(`sample export written to ${out}`);
}
