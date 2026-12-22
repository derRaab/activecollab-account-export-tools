import { getRouteApi, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { EstimateRow, InvoiceDetail, InvoiceRow } from "../api";
import { ByLine, ProjectLink } from "../components/links";
import { DataTable, type Columns } from "../components/table";
import { Badge, Card, Empty, Fields, PageHeader, RawJson, useKey } from "../components/ui";
import { date, dateTime, isoDay, markupToText, money } from "../format";

const invoicesRoute = getRouteApi("/x/$key/invoices");
const invoiceRoute = getRouteApi("/x/$key/invoices/$invoiceId");
const estimatesRoute = getRouteApi("/x/$key/estimates");
const estimateRoute = getRouteApi("/x/$key/estimates/$estimateId");

const INVOICE_TONE = { canceled: "red", closed: "green", sent: "blue", draft: "gray" } as const;
const ESTIMATE_TONE: Record<string, "green" | "red" | "gray" | "blue"> = { won: "green", lost: "red", draft: "gray", sent: "blue" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const num = (s: string) => Number(s) || 0; // only for sorting; display uses the decimal string
const amount = (s: string) => <span className="whitespace-nowrap tabular-nums">{money(s)}</span>;

export function InvoicesPage() {
  const rows = invoicesRoute.useLoaderData();
  const key = useKey();
  const cols: Columns<InvoiceRow> = [
    {
      id: "number",
      accessorKey: "number",
      header: "Number",
      cell: (c) => (
        <Link to="/x/$key/invoices/$invoiceId" params={{ key, invoiceId: String(c.row.original.id) }} className="font-medium">
          {c.row.original.number || `#${c.row.original.id}`}
        </Link>
      ),
      sortFn: "alphanumeric",
    },
    { id: "company", accessorKey: "companyName", header: "Client", sortFn: "text" },
    { id: "issued", accessorKey: "issuedOn", header: "Issued", cell: (c) => <span className="whitespace-nowrap">{isoDay(c.row.original.issuedOn)}</span>, sortFn: "alphanumeric" },
    { id: "due", accessorKey: "dueOn", header: "Due", cell: (c) => <span className="whitespace-nowrap">{isoDay(c.row.original.dueOn)}</span>, sortFn: "alphanumeric" },
    { id: "status", accessorKey: "status", header: "Status", cell: (c) => <Badge tone={INVOICE_TONE[c.row.original.status]}>{cap(c.row.original.status)}</Badge>, sortFn: "text" },
    { id: "total", accessorFn: (r) => num(r.total), header: "Total", cell: (c) => amount(c.row.original.total), sortFn: "basic" },
    { id: "balance", accessorFn: (r) => num(r.balanceDue), header: "Balance due", cell: (c) => amount(c.row.original.balanceDue), sortFn: "basic" },
  ];
  return (
    <div className="max-w-6xl">
      <PageHeader title="Invoices" meta={`${rows.length} invoices. Amounts are shown as exported; the export has no currency list.`} />
      <Card>
        <DataTable data={rows} columns={cols} initialSort={[{ id: "issued", desc: true }]} empty="No invoices in this export." />
      </Card>
    </div>
  );
}

function Items({ items }: { items: InvoiceDetail["items"] }) {
  if (!items.length) return <Empty>No line items.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <th className="py-2 pr-2">#</th>
            <th className="py-2 pr-2">Description</th>
            <th className="py-2 pr-2 text-right">Qty</th>
            <th className="py-2 pr-2 text-right">Unit cost</th>
            <th className="py-2 pr-2 text-right">Discount</th>
            <th className="py-2 pr-2 text-right">Tax</th>
            <th className="py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={`${i.position}-${i.id}`} className="border-b border-slate-100 align-top last:border-0">
              <td className="py-2 pr-2 text-slate-400">{i.position + 1}</td>
              {/* Descriptions can contain markup in the export: converted to plain text. */}
              <td className="py-2 pr-2 whitespace-pre-wrap">{markupToText(i.description)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{i.quantity}</td>
              <td className="py-2 pr-2 text-right">{amount(i.unitCost)}</td>
              <td className="py-2 pr-2 text-right">{Number(i.discountRate) ? `${i.discountRate} %` : "—"}</td>
              <td className="py-2 pr-2 text-right">{Number(i.firstTax) || Number(i.secondTax) ? amount(String(i.firstTax)) : "—"}</td>
              <td className="py-2 text-right font-medium">{amount(i.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Totals({ t }: { t: InvoiceDetail["totals"] }) {
  const row = (k: string, v: ReactNode, strong = false) => (
    <div className={`flex justify-between gap-8 py-1 ${strong ? "border-t border-slate-200 pt-2 font-semibold" : ""}`}>
      <span className="text-slate-500">{k}</span>
      {v}
    </div>
  );
  return (
    <div className="ml-auto w-72 text-sm">
      {row("Subtotal", amount(t.subtotal))}
      {Number(t.discount) !== 0 && row(`Discount${Number(t.discountRate) ? ` (${t.discountRate} %)` : ""}`, amount(t.discount))}
      {row("Tax", amount(t.tax))}
      {row("Total", amount(t.total), true)}
      {row("Paid", amount(t.paidAmount))}
      {row("Balance due", amount(t.balanceDue))}
    </div>
  );
}

function Note({ title, text }: { title: string; text: string }) {
  if (!text) return null;
  return (
    <Card title={title}>
      <p className="text-sm whitespace-pre-wrap">{text}</p>
    </Card>
  );
}

export function InvoicePage() {
  const i = invoiceRoute.useLoaderData();
  const key = useKey();
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        kicker={
          <Link to="/x/$key/invoices" params={{ key }} className="text-slate-500">
            Invoices
          </Link>
        }
        title={`Invoice ${i.number}`}
        meta={
          <>
            <Badge tone={INVOICE_TONE[i.status]}>{cap(i.status)}</Badge>
            <span>{i.companyName}</span>
          </>
        }
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Client">
          <p className="font-medium">{i.companyName}</p>
          <p className="mt-1 text-sm whitespace-pre-wrap text-slate-600">{i.companyAddress}</p>
        </Card>
        <Card title="Details">
          <Fields
            items={[
              ["Issued", isoDay(i.issuedOn)],
              ["Due", isoDay(i.dueOn)],
              ["Sent", i.sentOn || "—"],
              ["Last payment", isoDay(i.lastPaymentOn)],
              ["Closed", i.closed.on ? <ByLine on={dateTime(i.closed.on)} by={i.closed.by} /> : "—"],
              ["Created", <ByLine on={dateTime(i.created.on)} by={i.created.by} />],
              ["PO number", i.purchaseOrderNumber || "—"],
              ["Project", i.project ? <ProjectLink id={i.project.id} name={i.project.name} /> : "—"],
            ]}
          />
        </Card>
      </div>
      <Card title="Line items">
        <Items items={i.items} />
        <div className="mt-4 border-t border-slate-100 pt-3">
          <Totals t={i.totals} />
        </div>
      </Card>
      <Note title="Note" text={i.note} />
      <Note title="Private note" text={i.privateNote} />
      <RawJson raw={i.raw} />
    </div>
  );
}

export function EstimatesPage() {
  const rows = estimatesRoute.useLoaderData();
  const key = useKey();
  const cols: Columns<EstimateRow> = [
    {
      id: "name",
      accessorKey: "name",
      header: "Estimate",
      cell: (c) => (
        <Link to="/x/$key/estimates/$estimateId" params={{ key, estimateId: String(c.row.original.id) }} className="font-medium">
          {c.row.original.name || `#${c.row.original.id}`}
        </Link>
      ),
      sortFn: "text",
    },
    { id: "company", accessorKey: "companyName", header: "Client", sortFn: "text" },
    { id: "created", accessorKey: "createdOn", header: "Created", cell: (c) => <span className="whitespace-nowrap">{date(c.row.original.createdOn)}</span>, sortFn: "basic" },
    { id: "sent", accessorKey: "sentOn", header: "Sent", cell: (c) => <span className="whitespace-nowrap">{date(c.row.original.sentOn)}</span>, sortFn: "basic" },
    { id: "status", accessorKey: "status", header: "Status", cell: (c) => <Badge tone={ESTIMATE_TONE[c.row.original.status] ?? "gray"}>{cap(c.row.original.status)}</Badge>, sortFn: "text" },
    { id: "total", accessorFn: (r) => num(r.total), header: "Total", cell: (c) => amount(c.row.original.total), sortFn: "basic" },
  ];
  return (
    <div className="max-w-6xl">
      <PageHeader title="Estimates" meta={`${rows.length} estimates`} />
      <Card>
        <DataTable data={rows} columns={cols} initialSort={[{ id: "created", desc: true }]} empty="No estimates in this export." />
      </Card>
    </div>
  );
}

export function EstimatePage() {
  const e = estimateRoute.useLoaderData();
  const key = useKey();
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        kicker={
          <Link to="/x/$key/estimates" params={{ key }} className="text-slate-500">
            Estimates
          </Link>
        }
        title={e.name}
        meta={
          <>
            <Badge tone={ESTIMATE_TONE[e.status] ?? "gray"}>{cap(e.status)}</Badge>
            <span>{e.companyName}</span>
          </>
        }
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Client">
          <p className="font-medium">{e.companyName}</p>
          <p className="mt-1 text-sm whitespace-pre-wrap text-slate-600">{e.companyAddress}</p>
        </Card>
        <Card title="Details">
          <Fields
            items={[
              ["Created", <ByLine on={dateTime(e.created.on)} by={e.created.by} />],
              ["Updated", <ByLine on={dateTime(e.updated.on)} by={e.updated.by} />],
              ["Sent", e.sent.on ? <ByLine on={dateTime(e.sent.on)} by={e.sent.by} /> : "—"],
              ["Recipients", e.recipients || "—"],
              ["Sent from", e.emailFrom || "—"],
            ]}
          />
        </Card>
      </div>
      <Card title="Line items">
        <Items items={e.items} />
        <div className="mt-4 border-t border-slate-100 pt-3">
          <Totals t={e.totals} />
        </div>
      </Card>
      <Note title="Note" text={e.note} />
      <Note title="Private note" text={e.privateNote} />
      <RawJson raw={e.raw} />
    </div>
  );
}
