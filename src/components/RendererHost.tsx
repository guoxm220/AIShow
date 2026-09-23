import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { AlertTriangle, FileQuestion, LoaderCircle, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { parseCsv, toCsvTable } from "../services/csv";
import { parentPath, readBinary, readText, resolveRelative } from "../services/workspace";
import type { WorkspaceTab } from "../types/workspace";

const OfficeRenderer = lazy(() => import("./OfficeRenderer"));

function LocalImage({
  rootId,
  baseDirectory,
  source,
  alt,
}: {
  rootId: string;
  baseDirectory: string;
  source?: string;
  alt?: string;
}) {
  const [resolved, setResolved] = useState<string | null>(null);

  useEffect(() => {
    if (!source) return;
    if (/^data:/i.test(source)) {
      setResolved(source);
      return;
    }
    const path = resolveRelative(baseDirectory, source);
    if (!path) return;
    let cancelled = false;
    readBinary(rootId, path)
      .then((document) => !cancelled && setResolved(document.dataUrl))
      .catch(() => !cancelled && setResolved(null));
    return () => {
      cancelled = true;
    };
  }, [baseDirectory, rootId, source]);

  if (!resolved) {
    return <span className="broken-asset">Image unavailable · {alt || source}</span>;
  }
  return <img src={resolved} alt={alt ?? ""} />;
}

function MarkdownPreview({ tab }: { tab: WorkspaceTab }) {
  const baseDirectory = parentPath(tab.relativePath);
  let headingIndex = 0;
  const headingProps = () => {
    const id = `md-heading-${headingIndex++}`;
    return { id, "data-heading-id": id };
  };
  return (
    <article className="markdown-preview preview-document">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          img: ({ src, alt }) => (
            <LocalImage
              rootId={tab.rootId}
              baseDirectory={baseDirectory}
              source={src}
              alt={alt ?? undefined}
            />
          ),
          a: ({ children }) => <span className="disabled-link">{children}</span>,
          h1: ({ children }) => <h1 {...headingProps()}>{children}</h1>,
          h2: ({ children }) => <h2 {...headingProps()}>{children}</h2>,
          h3: ({ children }) => <h3 {...headingProps()}>{children}</h3>,
          h4: ({ children }) => <h4 {...headingProps()}>{children}</h4>,
          h5: ({ children }) => <h5 {...headingProps()}>{children}</h5>,
          h6: ({ children }) => <h6 {...headingProps()}>{children}</h6>,
        }}
      >
        {tab.content}
      </ReactMarkdown>
    </article>
  );
}

const MAX_CSV_ROWS = 2_000;
const MAX_CSV_CELLS = 50_000;

function delimiterLabel(delimiter: string) {
  if (delimiter === ",") return "逗号";
  if (delimiter === ";") return "分号";
  if (delimiter === "\t") return "Tab";
  if (delimiter === "|") return "竖线";
  return delimiter || "未知";
}

function CsvPreview({ tab }: { tab: WorkspaceTab }) {
  const parsed = useMemo(() => parseCsv(tab.content), [tab.content]);
  const [firstRowIsHeader, setFirstRowIsHeader] = useState(true);
  const table = useMemo(
    () => toCsvTable(parsed.records, firstRowIsHeader),
    [firstRowIsHeader, parsed.records],
  );
  const rowLimit = table.columns.length
    ? Math.min(MAX_CSV_ROWS, Math.max(1, Math.floor(MAX_CSV_CELLS / table.columns.length)))
    : MAX_CSV_ROWS;
  const visibleRows = table.rows.slice(0, rowLimit);
  const truncated = table.truncated;

  if (!parsed.records.length) {
    return (
      <div className="unsupported-preview">
        <FileQuestion size={28} />
        <strong>CSV 文件为空</strong>
        <span>在源码模式中添加数据后，这里会显示表格。</span>
      </div>
    );
  }

  return (
    <div className="csv-preview">
      <div className="csv-toolbar">
        <button
          className={firstRowIsHeader ? "active" : ""}
          aria-pressed={firstRowIsHeader}
          onClick={() => setFirstRowIsHeader((value) => !value)}
        >
          <span className="csv-check">{firstRowIsHeader ? "✓" : ""}</span>
          首行作为表头
        </button>
        <span>{table.totalRows.toLocaleString()} 行</span>
        <span>{table.totalColumns.toLocaleString()} 列</span>
        <span>分隔符：{delimiterLabel(parsed.delimiter)}</span>
        {parsed.errors.length > 0 && (
          <span className="csv-warning" title={parsed.errors.join("\n")}>
            <AlertTriangle size={12} /> {parsed.errors.length} 个解析提示
          </span>
        )}
        {truncated && <span className="csv-limit">当前显示前 {visibleRows.length.toLocaleString()} 行、{table.columns.length.toLocaleString()} 列</span>}
      </div>
      <div className="csv-table-wrap">
        <table>
          <thead>
            <tr>
              <th className="csv-row-number csv-corner">#</th>
              {table.columns.map((column, index) => (
                <th key={`${column}-${index}`} title={column}>
                  <span className="csv-column-index">{index + 1}</span>
                  <span>{column}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <th className="csv-row-number">{rowIndex + 1}</th>
                {row.map((cell, columnIndex) => (
                  <td
                    className={cell === "" ? "empty" : ""}
                    key={columnIndex}
                    title={cell || "空值"}
                    onDoubleClick={() => void navigator.clipboard.writeText(cell)}
                  >
                    {cell || <span>—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="csv-footnote">双击单元格可复制完整内容</div>
    </div>
  );
}

async function rewriteCssUrls(rootId: string, baseDirectory: string, css: string) {
  let result = css;
  const matches = Array.from(css.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi));
  for (const match of matches) {
    const source = match[2].trim();
    if (/^(data:|blob:|#)/i.test(source)) continue;
    if (/^[a-z]+:/i.test(source) || source.startsWith("//")) {
      result = result.split(match[0]).join("url('')");
      continue;
    }
    const path = resolveRelative(baseDirectory, source);
    if (!path) {
      result = result.split(match[0]).join("url('')");
      continue;
    }
    try {
      const asset = await readBinary(rootId, path);
      result = result.split(match[0]).join(`url("${asset.dataUrl}")`);
    } catch {
      result = result.split(match[0]).join("url('')");
    }
  }
  return result;
}

async function prepareHtml(tab: WorkspaceTab) {
  const clean = DOMPurify.sanitize(tab.content, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "base"],
    FORBID_ATTR: ["srcdoc"],
  });
  const document = new DOMParser().parseFromString(clean, "text/html");
  const baseDirectory = parentPath(tab.relativePath);

  const links = Array.from(document.querySelectorAll("link"));
  for (const link of links) {
    const source = link.getAttribute("href") ?? "";
    const path = link.rel.toLowerCase() === "stylesheet" ? resolveRelative(baseDirectory, source) : null;
    if (path) {
      try {
        const stylesheet = await readText(tab.rootId, path);
        const style = document.createElement("style");
        style.textContent = await rewriteCssUrls(tab.rootId, parentPath(path), stylesheet.content);
        link.replaceWith(style);
        continue;
      } catch {
        // The missing stylesheet is removed below.
      }
    }
    link.remove();
  }

  for (const image of Array.from(document.querySelectorAll("img[src]"))) {
    const source = image.getAttribute("src") ?? "";
    if (/^data:/i.test(source)) continue;
    const path = resolveRelative(baseDirectory, source);
    if (!path) {
      image.removeAttribute("src");
      continue;
    }
    try {
      image.setAttribute("src", (await readBinary(tab.rootId, path)).dataUrl);
    } catch {
      image.removeAttribute("src");
    }
  }

  for (const style of Array.from(document.querySelectorAll("style"))) {
    style.textContent = await rewriteCssUrls(tab.rootId, baseDirectory, style.textContent ?? "");
  }
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[style]"))) {
    element.setAttribute(
      "style",
      await rewriteCssUrls(tab.rootId, baseDirectory, element.getAttribute("style") ?? ""),
    );
  }
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    anchor.removeAttribute("href");
  }

  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; object-src 'none'; frame-src 'none'; connect-src 'none'";
  document.head.prepend(policy);
  return `<!doctype html>${document.documentElement.outerHTML}`;
}

function HtmlPreview({ tab }: { tab: WorkspaceTab }) {
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      prepareHtml(tab)
        .then((value) => !cancelled && setSource(value))
        .finally(() => !cancelled && setLoading(false));
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab.content, tab.relativePath, tab.rootId]);

  if (loading) return <div className="renderer-loading"><LoaderCircle className="spin" size={18} /> 正在准备安全预览</div>;
  return <iframe className="html-preview" title={`${tab.name} 预览`} sandbox="" srcDoc={source} />;
}

function ImagePreview({ tab }: { tab: WorkspaceTab }) {
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const changeZoom = (next: number) => {
    setFit(false);
    setZoom(Math.min(4, Math.max(0.25, next)));
  };
  return (
    <div className="image-preview-shell">
      <div className="media-toolbar">
        <button title="缩小" onClick={() => changeZoom(zoom - 0.25)}><ZoomOut size={13} /></button>
        <span>{fit ? "适合窗口" : `${Math.round(zoom * 100)}%`}</span>
        <button title="放大" onClick={() => changeZoom(zoom + 0.25)}><ZoomIn size={13} /></button>
        <button title="实际大小" onClick={() => { setFit(false); setZoom(1); }}>100%</button>
        <button title="适合窗口" onClick={() => setFit(true)}><Maximize2 size={13} /> 适合窗口</button>
      </div>
      <div className="media-preview">
        <img
          src={tab.dataUrl}
          alt={tab.name}
          style={fit ? undefined : { width: `${zoom * 100}%`, maxWidth: "none", maxHeight: "none" }}
        />
      </div>
    </div>
  );
}

export function RendererHost({ tab, onCharacterCount }: { tab: WorkspaceTab; onCharacterCount: (tabId: string, count: number) => void }) {
  if (tab.mediaKind === "word" || tab.mediaKind === "spreadsheet") {
    return <Suspense fallback={<div className="renderer-loading"><LoaderCircle className="spin" size={18} /> 正在载入 Office 预览</div>}><OfficeRenderer tab={tab} onCharacterCount={onCharacterCount} /></Suspense>;
  }
  if (tab.mediaKind === "image") {
    return <ImagePreview tab={tab} />;
  }
  if (tab.mediaKind === "pdf") {
    return <iframe className="pdf-preview" title={tab.name} src={tab.dataUrl} />;
  }
  if (["md", "markdown"].includes(tab.extension)) return <MarkdownPreview tab={tab} />;
  if (tab.extension === "csv") return <CsvPreview tab={tab} />;
  if (["html", "htm"].includes(tab.extension)) return <HtmlPreview tab={tab} />;
  return (
    <div className="unsupported-preview">
      <FileQuestion size={28} />
      <strong>.{tab.extension || "txt"} 暂无渲染预览</strong>
      <span>请在源码模式中查看和编辑此文件。</span>
    </div>
  );
}
