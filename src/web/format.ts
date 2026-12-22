/** Display formatting. Money stays a decimal string (no floats). */

const dateFmt = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });
/** Date-only fields (due_on, start_on, record_date) have an unknown time zone: shown as UTC dates. */
const dateUtcFmt = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const DASH = "—";

/** Unix seconds (0 = not set) as a local date and time. */
export function dateTime(s: number | null | undefined): string {
  return s ? dateTimeFmt.format(new Date(s * 1000)) : DASH;
}
/** Unix seconds as a local date. */
export function date(s: number | null | undefined): string {
  return s ? dateFmt.format(new Date(s * 1000)) : DASH;
}
/** Unix seconds of a calendar-day field. */
export function day(s: number | null | undefined): string {
  return s ? dateUtcFmt.format(new Date(s * 1000)) : DASH;
}
/** `YYYY-MM-DD` (invoices). */
export function isoDay(s: string | null | undefined): string {
  if (!s) return DASH;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? dateUtcFmt.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))) : s;
}

/** Group the integer part of a decimal string: "12345.60" → "12,345.60". */
export function money(s: string | null | undefined): string {
  if (s === null || s === undefined || s === "") return DASH;
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s.trim());
  if (!m) return s;
  const sep = (1000).toLocaleString().replace(/\d/g, "") || ",";
  const dec = (1.5).toLocaleString().replace(/\d/g, "") || ".";
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, sep)}${m[3] ? dec + m[3].slice(1) : ""}`;
}

export function hours(h: number): string {
  return `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, "")} h`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Billable status values 0–3 aren't documented; this is the assumed meaning (docs/export-format.md). */
export const BILLABLE: Record<number, string> = { 0: "Not billable", 1: "Billable", 2: "Pending payment", 3: "Paid" };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * Text fields that sometimes carry HTML markup (line item descriptions): line breaks become newlines and
 * tags are dropped. The result is still rendered as text, never as HTML.
 */
export function markupToText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
