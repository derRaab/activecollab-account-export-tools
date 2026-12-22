/**
 * Serving uploaded files. The path always comes from the record (`local_path`), looked up by numeric id.
 * It is checked again against the location pattern and must resolve (symlinks included) inside upload/.
 */
import { closeSync, existsSync, openSync, readSync, realpathSync, statSync } from "node:fs";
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

const SNIFF_BYTES = 4096;
const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((ch) => ch.charCodeAt(0));

/**
 * Detect a file's type from its first bytes, for uploads without a record (no declared type).
 * Result: an image, PDF or ZIP type from the magic number; text/plain for UTF-8 with no NUL; else octet-stream.
 */
export function sniffMime(absPath: string): string {
  let b: Uint8Array;
  try {
    const fd = openSync(absPath, "r");
    try {
      const buf = Buffer.alloc(SNIFF_BYTES);
      b = buf.subarray(0, readSync(fd, buf, 0, SNIFF_BYTES, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return "application/octet-stream";
  }
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, ascii("GIF87a")) || startsWith(b, ascii("GIF89a"))) return "image/gif";
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8)) return "image/webp";
  if (startsWith(b, ascii("%PDF-"))) return "application/pdf";
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return "application/zip";
  if (b.length > 0 && !b.includes(0)) {
    // A multi-byte character may be cut off at the end of the sample.
    for (let cut = 0; cut <= Math.min(3, b.length - 1); cut++) {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(0, b.length - cut));
        return "text/plain";
      } catch {
        if (b.length < SNIFF_BYTES) break;
      }
    }
  }
  return "application/octet-stream";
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
