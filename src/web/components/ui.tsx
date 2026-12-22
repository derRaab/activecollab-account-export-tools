/** Small presentational building blocks. All record values are rendered as text, except <Html>. */
import { getRouteApi } from "@tanstack/react-router";
import type { ReactNode } from "react";

const xApi = getRouteApi("/x/$key");
/** Key of the export the current page belongs to. */
export const useKey = () => xApi.useParams().key;
export const useLookups = () => xApi.useLoaderData().lookups;

export function PageHeader({ title, kicker, meta, actions }: { title: ReactNode; kicker?: ReactNode; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {kicker && <div className="mb-1 text-sm text-slate-500">{kicker}</div>}
        <h1 className="text-2xl font-semibold break-words text-slate-900">{title}</h1>
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ title, children, actions, className = "" }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white shadow-sm ${className}`}>
      {title && (
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const TONES = {
  gray: "bg-slate-100 text-slate-700",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  red: "bg-rose-50 text-rose-700 ring-rose-600/20",
  violet: "bg-violet-50 text-violet-700 ring-violet-600/20",
} as const;

export function Badge({ children, tone = "gray", title }: { children: ReactNode; tone?: keyof typeof TONES; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-transparent ring-inset ${TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Label chip with the export's color. The color is applied through the CSSOM (allowed by the CSP), and only if it's a hex color. */
export function LabelChip({ name, color }: { name: string; color?: string | null }) {
  const c = color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium whitespace-nowrap text-slate-700">
      <span className="h-2 w-2 rounded-full bg-slate-300" ref={(el) => void (el && c && el.style.setProperty("background-color", c))} />
      {name}
    </span>
  );
}

/** Sanitized HTML from the import (body_html). The only place where record content is rendered as HTML. */
export function Html({ html, empty = "No description." }: { html: string | null | undefined; empty?: string }) {
  if (!html) return <p className="text-sm text-slate-400 italic">{empty}</p>;
  return <div className="ac-body" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Text with control-character highlight markers from the search API, rendered as <mark>. */
export function Highlighted({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /\u0002([^\u0003]*)\u0003/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(<mark key={m.index}>{m[1]}</mark>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function Fields({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="min-w-0 break-words text-slate-800">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-400">{children}</p>;
}

/** Every stored field of the record (raw export JSON minus secrets), as text. */
export function RawJson({ raw }: { raw: Record<string, unknown> }) {
  return (
    <details className="mt-6 rounded-lg border border-slate-200 bg-white text-sm shadow-sm">
      <summary className="cursor-pointer px-4 py-2.5 font-medium text-slate-600 select-none">All fields (original export data)</summary>
      <pre className="max-h-[480px] overflow-auto border-t border-slate-100 p-4 font-mono text-xs whitespace-pre-wrap text-slate-700">{JSON.stringify(raw, null, 2)}</pre>
    </details>
  );
}

export function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900"}`}
    >
      {children}
    </button>
  );
}

export const inputClass =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";
export const buttonClass = "inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50";
export const primaryButtonClass = "inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50";
