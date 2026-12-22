import { describe, expect, test } from "bun:test";
import { decodeEntities, htmlToText, safeHref, sanitizeHtml } from "../src/import/sanitize";

const clean = (h: string) => sanitizeHtml(h, { inlineImage: (id) => (id === 5 ? "/api/attachments/5/inline" : null) });
/** No executable content may survive in tags. */
const assertInert = (out: string) => {
  for (const tag of out.match(/<[^>]*>/g) ?? []) {
    expect(tag).not.toMatch(/\son[a-z]+\s*=/i);
    expect(tag).not.toMatch(/javascript:|vbscript:|data:/i);
    expect(tag).not.toMatch(/^<\/?(script|style|svg|math|iframe|object|embed|form|input|button|textarea|template|noscript|base|link|meta)\b/i);
    expect(tag).not.toMatch(/\sstyle\s*=/i);
  }
};

const VECTORS = [
  `<script>alert(1)</script>`,
  `<img src=x onerror=alert(1)>`,
  `<svg onload=alert(1)><circle/></svg>`,
  `<svg><script>alert(1)</script></svg>`,
  `<math><mi xlink:href="javascript:alert(1)">x</mi></math>`,
  `<a href="javascript:alert(1)">x</a>`,
  `<a href="JaVaScRiPt:alert(1)">x</a>`,
  `<a href="java&#x73;cript:alert(1)">x</a>`,
  `<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">x</a>`,
  `<a href="jav&#x09;ascript:alert(1)">x</a>`,
  `<a href=" javascript:alert(1)">x</a>`,
  `<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>`,
  `<a href="vbscript:msgbox(1)">x</a>`,
  `<iframe src="javascript:alert(1)"></iframe>`,
  `<object data="javascript:alert(1)"></object>`,
  `<embed src="javascript:alert(1)">`,
  `<form action="javascript:alert(1)"><button>x</button></form>`,
  `<input autofocus onfocus=alert(1)>`,
  `<details open ontoggle=alert(1)>x</details>`,
  `<div style="background:url(javascript:alert(1))">x</div>`,
  `<p style="position:fixed;top:0">overlay</p>`,
  `<style>@import "http://evil.invalid/x.css";</style>`,
  `<base href="http://evil.invalid/">`,
  `<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
  `<link rel="stylesheet" href="http://evil.invalid/x.css">`,
  `<template><img src=x onerror=alert(1)></template>`,
  `<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>`,
  `<!--<img src=x onerror=alert(1)>-->`,
  `<img src="x" alt="" onerror="alert(1)"//>`,
  `<a href="https://ok.example" onclick="alert(1)">ok</a>`,
  `<table background="javascript:alert(1)"><tr><td>x</td></tr></table>`,
  `<span data-user-id="1&quot; onmouseover=&quot;alert(1)">x</span>`,
  `<img attachment-id="5" src="https://old.invalid/x" onerror="alert(1)">`,
  `<a href="https://ok.example/&quot;onmouseover=&quot;alert(1)">x</a>`,
  `<xmp><img src=x onerror=alert(1)></xmp>`,
  `<textarea><img src=x onerror=alert(1)></textarea>`,
];

describe("sanitizeHtml", () => {
  for (const v of VECTORS) test(`neutralizes ${v.slice(0, 60)}`, () => assertInert(clean(v)));

  test("keeps formatting and safe links", () => {
    const out = clean(`<p>Hi <strong>there</strong> <a href="https://example.test/a?b=1&amp;c=2">link</a></p><ul><li>x</li></ul>`);
    expect(out).toContain("<strong>there</strong>");
    expect(out).toContain('href="https://example.test/a?b=1&amp;c=2"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain("<li>x</li>");
  });
  test("mailto links survive", () => expect(clean(`<a href="mailto:jane@example.test">m</a>`)).toContain('href="mailto:jane@example.test"'));
  test("inline images are rewritten to local URLs", () => {
    expect(clean(`<img attachment-id="5" src="https://old.invalid/x" alt="pic">`)).toBe('<img src="/api/attachments/5/inline" alt="pic" loading="lazy" data-attachment-id="5">');
    expect(clean(`<img object-id="5" src="https://old.invalid/x">`)).toContain('src="/api/attachments/5/inline"');
  });
  test("unknown inline images and remote images never load", () => {
    expect(clean(`<img attachment-id="6" src="https://old.invalid/x">`)).toBe('<span class="ac-missing-image">[image]</span>');
    const ext = clean(`<img src="https://cdn.example.test/p.png" alt="a &quot;b&quot;">`);
    expect(ext).not.toContain("<img");
    expect(ext).toContain('class="ac-external-image"');
    expect(ext).toContain("[image: a &quot;b&quot;]");
  });
  test("unknown elements are unwrapped, comments removed", () => {
    expect(clean(`<custom-tag>text</custom-tag><!-- c -->`)).toBe("text");
  });
  test("table attributes", () => {
    expect(clean(`<table><tr><td colspan="2" rowspan="x" style="c">a</td></tr></table>`)).toBe('<table><tr><td colspan="2">a</td></tr></table>');
  });
});

describe("helpers", () => {
  test("decodeEntities", () => {
    expect(decodeEntities("&lt;b&gt; &amp; &#x41;&#66; &nbsp;&unknown;")).toBe("<b> & AB  &unknown;");
  });
  test("safeHref", () => {
    expect(safeHref("https://example.test/x")).toBe("https://example.test/x");
    expect(safeHref("java\nscript:alert(1)")).toBeNull();
    expect(safeHref("/relative/path")).toBeNull();
    expect(safeHref("ftp://example.test")).toBeNull();
  });
  test("htmlToText", () => {
    expect(htmlToText("<p>Grüße</p><p>caf&eacute; &amp; more</p><br>x")).toBe("Grüße caf&eacute; & more x");
  });
});
