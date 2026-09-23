import { describe, expect, it } from "vitest";
import { buildMarkdown, safeFileName } from "./markdown";
import type { ExtractedPage } from "./types";

const page: ExtractedPage = {
  title: "Page",
  author: "Ada Lovelace",
  description: "",
  site: "Example",
  published: "2026-08-20",
  image: "",
  url: "https://example.com/article",
  markdown: "First paragraph.\n\n## Detail",
  wordCount: 4,
  usedSelection: false,
};

describe("AIShow Clipper Markdown", () => {
  it("creates durable frontmatter and source context", () => {
    const markdown = buildMarkdown(page, 'A "quoted" page', "2026-08-20T10:00:00.000Z");
    expect(markdown).toContain('title: "A \\"quoted\\" page"');
    expect(markdown).toContain('source: "https://example.com/article"');
    expect(markdown).toContain("# A \"quoted\" page");
    expect(markdown).toContain("First paragraph.");
  });

  it("sanitizes local file names", () => {
    expect(safeFileName("A/B: page?")).toBe("A-B- page-.md");
    expect(safeFileName("...")).toBe("网页剪藏.md");
  });
});
