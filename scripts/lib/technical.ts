/**
 * Technical fields: their distinct values may be reported (e.g. `class`, `type`, `status`, `parent_type`).
 * Values are additionally required to match TECHNICAL_VALUE before they are printed.
 */
export const TECHNICAL_KEY = /^(class|type|status|kind|mime_type|.*_type|.*_class|.*_status)$/;
/** Identifiers, namespaced class names (`A\\B\\C`), MIME types (`application/vnd.x+xml`), or empty. */
export const TECHNICAL_VALUE = /^$|^[A-Za-z_][A-Za-z0-9_]{0,63}(\\[A-Za-z_][A-Za-z0-9_]{0,63}){0,8}$|^[a-z]+\/[A-Za-z0-9.+\-_]{1,100}$/;
export const MAX_DISTINCT_TECHNICAL = 50;

export function isTechnicalKey(key: string | null): boolean {
  return key !== null && TECHNICAL_KEY.test(key);
}
