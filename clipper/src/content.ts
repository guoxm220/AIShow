import Defuddle from "defuddle";
import { createMarkdownContent } from "defuddle/full";
import type { ExtractedPage } from "./types";

function selectedHtml() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
  const container = document.createElement("div");
  container.appendChild(selection.getRangeAt(0).cloneContents());
  return container.innerHTML;
}

async function extractPage(): Promise<ExtractedPage> {
  const defuddle = new Defuddle(document, { url: document.URL });
  const timeout = new Promise<never>((_, reject) => {
    window.setTimeout(() => reject(new Error("Content extraction timed out")), 8000);
  });
  const result = await Promise.race([defuddle.parseAsync(), timeout]).catch(() => defuddle.parse());
  const selection = selectedHtml();
  const content = selection || result.content;
  const markdown = createMarkdownContent(content, document.URL).trim();
  if (!markdown) throw new Error("No readable content was found on this page");

  return {
    title: result.title || document.title || "网页剪藏",
    author: result.author || "",
    description: result.description || "",
    site: result.site || window.location.hostname,
    published: result.published || "",
    image: result.image || "",
    url: document.URL,
    markdown,
    wordCount: result.wordCount || markdown.split(/\s+/).filter(Boolean).length,
    usedSelection: Boolean(selection),
  };
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request?.action !== "extract-page") return;
  void extractPage()
    .then((page) => sendResponse({ ok: true, page }))
    .catch((error: unknown) => sendResponse({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }));
  return true;
});
