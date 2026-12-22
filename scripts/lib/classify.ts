/** Value-shape classification. Returns category names only, never values. */

export type StringShape =
  | "empty"
  | "iso-datetime"
  | "iso-date"
  | "date-other"
  | "numeric"
  | "email"
  | "uuid"
  | "hex-hash"
  | "url"
  | "html"
  | "path-like"
  | "token-like"
  | "text";

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_OTHER = /^(\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}\/\d{2}\/\d{2})$/;
const NUMERIC = /^-?\d+(\.\d+)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{16,}$/i;
const URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const HTML = /<\/?[a-z][a-z0-9]*(\s[^>]*)?\/?>/i;
const PATH_LIKE = /^[^\s]*\/[^\s]*\.[A-Za-z0-9]{1,5}$/;
const TOKEN = /^[A-Za-z0-9+/_\-=.]{32,}$/;

export function classifyString(s: string): StringShape {
  if (s.length === 0) return "empty";
  if (ISO_DATETIME.test(s)) return "iso-datetime";
  if (ISO_DATE.test(s)) return "iso-date";
  if (DATE_OTHER.test(s)) return "date-other";
  if (NUMERIC.test(s)) return "numeric";
  if (EMAIL.test(s)) return "email";
  if (UUID.test(s)) return "uuid";
  if (HEX.test(s)) return "hex-hash";
  if (URL_RE.test(s)) return "url";
  if (HTML.test(s)) return "html";
  if (PATH_LIKE.test(s)) return "path-like";
  if (TOKEN.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)) return "token-like";
  return "text";
}

/** Plausible unix timestamp in seconds (2000-01-01 .. 2100-01-01). */
export function looksLikeUnixSeconds(n: number): boolean {
  return Number.isInteger(n) && n >= 946684800 && n < 4102444800;
}

export type KeyFlag = "email" | "numeric" | "uuid" | "hex-hash" | "date" | "whitespace" | "non-ascii" | "uppercase" | "unusual-chars";

/** Flags for a property name that suggest data is being used as an object key. */
export function flagKey(k: string): KeyFlag[] {
  const flags: KeyFlag[] = [];
  if (EMAIL.test(k)) flags.push("email");
  if (/^\d+$/.test(k)) flags.push("numeric");
  if (UUID.test(k)) flags.push("uuid");
  if (HEX.test(k)) flags.push("hex-hash");
  if (ISO_DATE.test(k) || ISO_DATETIME.test(k) || DATE_OTHER.test(k)) flags.push("date");
  if (/\s/.test(k)) flags.push("whitespace");
  if (/[^\x00-\x7f]/.test(k)) flags.push("non-ascii");
  if (/[A-Z]/.test(k)) flags.push("uppercase");
  if (!flags.length && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) flags.push("unusual-chars");
  return flags;
}
