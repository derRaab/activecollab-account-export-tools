/**
 * Security headers and request checks for the local server.
 * The server binds to 127.0.0.1. These checks also stop DNS rebinding (foreign Host header)
 * and cross-site requests (foreign Origin), because any website could otherwise talk to a local port.
 */

/** CSP for the app itself: no inline scripts, no remote anything. */
export const APP_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "object-src 'none'",
].join("; ");

/** CSP for served files: they can't run scripts or load anything, even if opened directly. */
export const FILE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox";
/** PDFs need the browser's viewer, which a sandboxed document can't use. Still no scripts or loads. */
export const PDF_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; object-src 'self'";

const COMMON: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "SAMEORIGIN",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/** Add the common headers, and the app CSP unless the response already has its own. */
export function secure(res: Response): Response {
  for (const [k, v] of Object.entries(COMMON)) res.headers.set(k, v);
  if (!res.headers.has("Content-Security-Policy")) res.headers.set("Content-Security-Policy", APP_CSP);
  return res;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(hostHeader: string): string {
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return "";
  }
}

/** Only loopback Host headers are accepted (blocks DNS rebinding). */
export function hostAllowed(req: Request): boolean {
  const host = req.headers.get("host") ?? new URL(req.url).host;
  return LOOPBACK.has(hostnameOf(host));
}

/**
 * State-changing requests must be JSON, from a loopback origin.
 * Browsers can't send `application/json` cross-site without a preflight, which we never answer.
 */
export function mutationAllowed(req: Request): boolean {
  const ct = req.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(ct)) return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true; // non-browser client (tests, curl)
  try {
    const u = new URL(origin);
    return (u.protocol === "http:" || u.protocol === "https:") && LOOPBACK.has(u.hostname);
  } catch {
    return false;
  }
}

/** `Content-Disposition` with an ASCII fallback and an RFC 5987 UTF-8 name. */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const clean = name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim() || "file";
  const ascii = clean.replace(/[^A-Za-z0-9._ -]/g, "_");
  const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
