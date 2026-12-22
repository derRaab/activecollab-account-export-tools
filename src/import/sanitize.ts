/**
 * HTML sanitizer for export bodies, built on Bun's HTMLRewriter (spec-compliant tokenizer).
 * Allowlist only: unknown elements are unwrapped, dangerous ones are removed with their content,
 * and only a few attributes survive. Inline images are rewritten to local attachment URLs.
 * The app additionally serves a strict Content-Security-Policy (defense in depth).
 */

const ALLOWED = new Set([
  "p", "br", "span", "div", "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "sub", "sup", "small", "mark",
  "ul", "ol", "li", "blockquote", "pre", "code", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "img",
]);
/** Removed together with everything inside. */
const DROP = new Set([
  "script", "style", "svg", "math", "noscript", "template", "iframe", "frame", "frameset", "object", "embed", "applet",
  "canvas", "button", "form", "input", "select", "option", "textarea", "title", "head", "meta", "link", "base",
  "audio", "video", "source", "track", "picture", "portal", "dialog", "xmp", "plaintext", "noembed", "noframes",
]);
const NUMERIC = /^\d{1,6}$/;
const TECH = /^[A-Za-z0-9_-]{1,40}$/;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", colon: ":", tab: "\t", newline: "\n", sol: "/", lpar: "(", rpar: ")" };

/** Decode HTML character references (named subset + numeric). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED[ref.toLowerCase()] ?? m;
  });
}

/** A link target that is safe to keep, or null. */
export function safeHref(raw: string): string | null {
  // Browsers ignore whitespace and control characters inside schemes ("java\nscript:").
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, "");
  if (/^mailto:/i.test(v)) return /["<>`]/.test(v) ? null : v;
  if (!/^https?:\/\//i.test(v)) return null;
  try {
    const href = new URL(v).href;
    return /["<>`]/.test(href) ? null : href;
  } catch {
    return null;
  }
}

export interface SanitizeOptions {
  /** Map an inline image's attachment id to a local URL, or null if unknown. */
  inlineImage?: (attachmentId: number) => string | null;
}

export interface SanitizeStats {
  removedElements: number;
  unwrappedElements: number;
  removedAttributes: number;
  inlineImages: number;
  unresolvedImages: number;
  externalImages: number;
}

export function emptyStats(): SanitizeStats {
  return { removedElements: 0, unwrappedElements: 0, removedAttributes: 0, inlineImages: 0, unresolvedImages: 0, externalImages: 0 };
}

/** HTMLRewriter's setAttribute escapes `"` only; escape `&` too so values round-trip exactly. */
const attr = (s: string) => s.replace(/&/g, "&amp;");
const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function sanitizeHtml(html: string, opts: SanitizeOptions = {}, stats: SanitizeStats = emptyStats()): string {
  if (!html) return "";
  const rewriter = new HTMLRewriter()
    .onDocument({
      comments(c) {
        c.remove();
      },
      doctype() {},
    })
    .on("*", {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (DROP.has(tag)) {
          stats.removedElements++;
          el.remove();
          return;
        }
        if (!ALLOWED.has(tag)) {
          stats.unwrappedElements++;
          el.removeAndKeepContent();
          return;
        }
        const attrs = [...el.attributes] as [string, string][];
        const get = (n: string) => attrs.find(([k]) => k === n)?.[1];
        for (const [name] of attrs) el.removeAttribute(name);
        stats.removedAttributes += attrs.length;

        if (tag === "a") {
          const href = get("href");
          const safe = href ? safeHref(href) : null;
          if (safe) {
            el.setAttribute("href", attr(safe));
            el.setAttribute("rel", "noopener noreferrer nofollow");
            el.setAttribute("target", "_blank");
            stats.removedAttributes--;
          }
        } else if (tag === "img") {
          const idRaw = get("attachment-id") ?? get("object-id");
          const id = idRaw && NUMERIC.test(idRaw) ? Number(idRaw) : null;
          const alt = decodeEntities(get("alt") ?? "");
          const local = id !== null ? (opts.inlineImage?.(id) ?? null) : null;
          if (local) {
            stats.inlineImages++;
            el.setAttribute("src", local);
            el.setAttribute("alt", attr(alt));
            el.setAttribute("loading", "lazy");
            el.setAttribute("data-attachment-id", String(id));
          } else {
            const src = get("src");
            const external = src ? safeHref(src) : null;
            if (id !== null) stats.unresolvedImages++;
            else stats.externalImages++;
            // Never load remote content: show a placeholder (with a plain link for external images).
            const label = escapeText(alt ? `[image: ${alt}]` : "[image]");
            el.replace(
              external && id === null ? `<a href="${escapeText(external)}" rel="noopener noreferrer nofollow" target="_blank" class="ac-external-image">${label}</a>` : `<span class="ac-missing-image">${label}</span>`,
              { html: true },
            );
          }
        } else if (tag === "td" || tag === "th") {
          for (const n of ["colspan", "rowspan"]) {
            const v = get(n);
            if (v && NUMERIC.test(v)) el.setAttribute(n, v);
          }
        } else if (tag === "ol") {
          const v = get("start");
          if (v && NUMERIC.test(v)) el.setAttribute("start", v);
        } else if (tag === "span") {
          // Mentions and entity links (technical values only).
          for (const n of ["data-user-id", "data-entity-type", "data-entity-id"]) {
            const v = get(n);
            if (v && TECH.test(v)) el.setAttribute(n, v);
          }
        }
      },
    });
  // Stray end tags of non-allowlisted elements (e.g. "</noscript>") are inert but noisy: drop them.
  return rewriter.transform(html).replace(/<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/g, (m, tag: string) => (ALLOWED.has(tag.toLowerCase()) ? m : ""));
}

const BLOCK = /<\/?(p|div|br|li|tr|td|th|h[1-6]|blockquote|pre|table|ul|ol|hr)\b[^>]*>/gi;

/** Plain text for full-text search (from already sanitized HTML, or plain text). */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(BLOCK, " ").replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}
