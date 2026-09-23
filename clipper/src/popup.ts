import { buildMarkdown, safeFileName } from "./markdown";
import type { ClippingEnvelope, ExtractedPage } from "./types";

type ExtractResponse = { ok: true; page: ExtractedPage } | { ok: false; error: string };

const titleInput = document.querySelector<HTMLInputElement>("#note-title")!;
const siteValue = document.querySelector<HTMLElement>("#site-value")!;
const wordValue = document.querySelector<HTMLElement>("#word-value")!;
const modeValue = document.querySelector<HTMLElement>("#mode-value")!;
const excerpt = document.querySelector<HTMLElement>("#excerpt")!;
const saveButton = document.querySelector<HTMLButtonElement>("#save-button")!;
const downloadButton = document.querySelector<HTMLButtonElement>("#download-button")!;
const status = document.querySelector<HTMLElement>("#status")!;

let activeTab: chrome.tabs.Tab | null = null;
let extractedPage: ExtractedPage | null = null;

function setStatus(message: string, kind: "quiet" | "error" | "success" = "quiet") {
  status.textContent = message;
  status.dataset.kind = kind;
}

function setBusy(busy: boolean) {
  saveButton.disabled = busy || !extractedPage;
  downloadButton.disabled = busy || !extractedPage;
  document.body.dataset.busy = busy ? "true" : "false";
}

async function loadCurrentPage() {
  setBusy(true);
  setStatus("正在提取正文…");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab ?? null;
  if (!tab?.id || !/^https?:/i.test(tab.url ?? "")) {
    throw new Error("请在普通网页中打开 AIShow Clipper。");
  }
  const response = await chrome.tabs.sendMessage(tab.id, { action: "extract-page" }) as ExtractResponse;
  if (!response.ok) throw new Error(response.error);

  extractedPage = response.page;
  titleInput.value = response.page.title;
  siteValue.textContent = response.page.site || new URL(response.page.url).hostname;
  wordValue.textContent = `${response.page.wordCount.toLocaleString()} 字`;
  modeValue.textContent = response.page.usedSelection ? "选中内容" : "智能正文";
  excerpt.textContent = response.page.description || response.page.markdown.replace(/[#>*_`\[\]]/g, "").slice(0, 210);
  setStatus("将保存到 AIShow 设置的本地收件箱");
  setBusy(false);
}

function preparedClipping() {
  if (!extractedPage) throw new Error("网页内容尚未提取完成。");
  const capturedAt = new Date().toISOString();
  const title = titleInput.value.trim() || extractedPage.title;
  return {
    title,
    capturedAt,
    markdown: buildMarkdown(extractedPage, title, capturedAt),
  };
}

saveButton.addEventListener("click", async () => {
  try {
    if (!activeTab?.id || !extractedPage) return;
    setBusy(true);
    setStatus("正在交给 AIShow…");
    const clipping = preparedClipping();
    const nonce = crypto.randomUUID();
    const envelope: ClippingEnvelope = {
      protocol: "aishow-clipper-v1",
      nonce,
      title: clipping.title,
      sourceUrl: extractedPage.url,
      markdown: clipping.markdown,
      capturedAt: clipping.capturedAt,
    };
    await navigator.clipboard.writeText(JSON.stringify(envelope));
    await chrome.tabs.update(activeTab.id, { url: `aishow://clip?nonce=${encodeURIComponent(nonce)}` });
    setStatus("已交给 AIShow", "success");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "error");
    setBusy(false);
  }
});

downloadButton.addEventListener("click", async () => {
  try {
    if (!extractedPage) return;
    const clipping = preparedClipping();
    const blobUrl = URL.createObjectURL(new Blob([clipping.markdown], { type: "text/markdown;charset=utf-8" }));
    await chrome.downloads.download({
      url: blobUrl,
      filename: safeFileName(clipping.title),
      saveAs: true,
    });
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    setStatus("Markdown 已下载", "success");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "error");
  }
});

void loadCurrentPage().catch((error: unknown) => {
  setStatus(
    error instanceof Error
      ? `${error.message} 若刚安装扩展，请刷新当前网页。`
      : String(error),
    "error",
  );
  setBusy(false);
});
