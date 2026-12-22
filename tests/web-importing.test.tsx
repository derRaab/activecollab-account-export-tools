/** The full-page importing view of the start page (rendered to a string). Invented data only. */
import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { ExportInfo } from "../src/web/api";
import { elapsed, ImportingView } from "../src/web/pages/exports";

const info = (over: Partial<ExportInfo>): ExportInfo => ({
  key: "0123456789ab",
  dir: "/invented/exports/sample-account",
  name: "sample-account",
  openedAt: null,
  status: "importing",
  dirOk: true,
  importedAt: null,
  exportedAt: null,
  importStartedAt: null,
  ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ");

describe("importing view", () => {
  test("while importing: name, elapsed time since the server started it, a way back", () => {
    const started = new Date(Date.now() - 83_000).toISOString();
    const t = text(renderToString(<ImportingView info={info({ importStartedAt: started })} onBack={() => {}} />));
    expect(t).toContain("Importing");
    expect(t).toContain("sample-account");
    expect(t).toMatch(/Running for 1:2[34]/);
    expect(t).toContain("Back to the start page");
    expect(t).not.toContain("failed");
  });
  test("right after opening, before the list knows the export", () => {
    const t = text(renderToString(<ImportingView info={null} onBack={() => {}} />));
    expect(t).toContain("the export");
    expect(t).toContain("Running for 0:00");
  });
  test("a failed import says so and offers to try again", () => {
    const failed = info({ status: "error" });
    const t = text(renderToString(<ImportingView info={failed} onBack={() => {}} onRetry={() => {}} />));
    expect(t).toContain("The import failed");
    expect(t).toContain("bun run import --export <folder>");
    expect(t).toContain("Try again");
    expect(t).not.toContain("Running for");
    expect(text(renderToString(<ImportingView info={failed} onBack={() => {}} />))).not.toContain("Try again");
  });
  test("elapsed time format", () => {
    expect(elapsed(0)).toBe("0:00");
    expect(elapsed(-5000)).toBe("0:00");
    expect(elapsed(65_000)).toBe("1:05");
    expect(elapsed(3_725_000)).toBe("1:02:05");
  });
});
