import { describe, expect, test } from "bun:test";
import { hours, markupToText, money } from "../src/web/format";

describe("web formatting", () => {
  test("money keeps decimal strings exact", () => {
    const sep = (1000).toLocaleString().replace(/\d/g, "") || ",";
    expect(money("1234567.89")).toBe(`1${sep}234${sep}567${(1.5).toLocaleString().replace(/\d/g, "")}89`);
    expect(money("0.10")).toContain("10");
    expect(money("")).toBe("—");
    expect(money("n/a")).toBe("n/a");
  });
  test("hours", () => {
    expect(hours(1)).toBe("1 h");
    expect(hours(1.5)).toBe("1.5 h");
  });
  test("markupToText drops tags and keeps line breaks", () => {
    expect(markupToText("Design<br>two rounds")).toBe("Design\ntwo rounds");
    expect(markupToText('<svg onload="x()">a</svg> &amp; b &#99999999; &#x41;')).toBe("a & b  A");
    expect(markupToText("<p>one</p><p>two</p>")).toBe("one\ntwo");
  });
});
