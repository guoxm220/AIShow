import { describe, expect, it } from "vitest";
import { extractMarkdownHeadings } from "./markdown";

describe("extractMarkdownHeadings", () => {
  it("extracts headings in document order and ignores code fences", () => {
    expect(extractMarkdownHeadings("# 标题\n## [链接](url) *重点*\n```md\n# 代码\n```\n### 结尾")).toEqual([
      { id: "md-heading-0", level: 1, text: "标题" },
      { id: "md-heading-1", level: 2, text: "链接 重点" },
      { id: "md-heading-2", level: 3, text: "结尾" },
    ]);
  });
});
