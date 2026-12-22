/**
 * Serving uploaded files. The path always comes from the record (`local_path`), looked up by numeric id.
 * It is checked again against the location pattern and must resolve (symlinks included) inside upload/.
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { safeLocation } from "../import/import";
import { contentDisposition, FILE_CSP, PDF_CSP } from "./security";

/** Types the browser may display inline. Everything else (SVG, HTML, Office, …) is a download. */
const INLINE_IMAGE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const INLINE_OTHER = new Set(["application/pdf", "text/plain"]);

export type Preview = "image" | "pdf" | "text" | null;

export function previewKind(mime: string): Preview {
  const m = mime.toLowerCase().split(";")[0]!.trim();
  if (INLINE_IMAGE.has(m)) return "image";
  if (m === "application/pdf") return "pdf";
  if (m === "text/plain") return "text";
  return null;
}

/** Absolute path of a stored file, or null if it is unsafe or missing. */
export function resolveStored(uploadDir: string, localPath: string | null): string | null {
  const loc = safeLocation(uploadDir, localPath);
  if (!loc) return null;
  const abs = join(uploadDir, loc);
  if (!existsSync(abs)) return null;
  try {
    const real = realpathSync(abs);
    const root = realpathSync(uploadDir);
    if (!real.startsWith(root + sep) || !statSync(real).isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

export interface ServeOptions {
  /** "inline" shows previewable types in the browser; other types are always downloads. */
  disposition: "inline" | "attachment";
  /** Only serve images (for `/inline`, the URL used in rewritten bodies). */
  imagesOnly?: boolean;
}

export function serveStored(absPath: string, name: string, mime: string, o: ServeOptions): Response | null {
  const kind = previewKind(mime);
  if (o.imagesOnly && kind !== "image") return null;
  const inline = o.disposition === "inline" && kind !== null;
  const type = inline ? (kind === "text" ? "text/plain; charset=utf-8" : mime.toLowerCase().split(";")[0]!.trim()) : "application/octet-stream";
  const file = Bun.file(absPath);
  return new Response(file, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(file.size),
      "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", name),
      "Content-Security-Policy": kind === "pdf" && inline ? PDF_CSP : FILE_CSP,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
