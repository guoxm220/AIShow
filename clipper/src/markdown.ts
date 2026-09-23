import type { ExtractedPage } from "./types";

function yamlString(value: string) {
  return JSON.stringify(value.replace(/\u0000/g, ""));
}

export function safeFileName(title: string) {
  const safe = title
    .trim()
    .replace(/[\\/?%*:|"<>\u0000-\u001f]/g, "-")
    .replace(/[.\s]+$/g, "")
    .slice(0, 120);
  return `${safe || "网页剪藏"}.md`;
}

export function buildMarkdown(page: ExtractedPage, title: string, capturedAt: string) {
  const cleanTitle = title.trim() || page.title.trim() || "网页剪藏";
  const properties = [
    ["title", cleanTitle],
    ["source", page.url],
    ["clipped", capturedAt],
    ["author", page.author],
    ["published", page.published],
    ["site", page.site],
    ["image", page.image],
  ].filter(([, value]) => Boolean(value));
  const frontmatter = properties
    .map(([key, value]) => `${key}: ${yamlString(value)}`)
    .join("\n");
  const sourceLabel = page.site || new URL(page.url).hostname;
  const selectionLabel = page.usedSelection ? " · 选中内容" : "";

  return [
    "---",
    frontmatter,
    "---",
    "",
    `# ${cleanTitle}`,
    "",
    `> 来源：[${sourceLabel}](${page.url})${selectionLabel}`,
    "",
    page.markdown.trim(),
    "",
  ].join("\n");
}
