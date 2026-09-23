import { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";
import mammoth from "mammoth";
import { AlertTriangle, FileQuestion, LoaderCircle } from "lucide-react";
import {
  MAX_SHEET_CELLS,
  MAX_SHEET_ROWS,
  dataUrlToArrayBuffer,
  readSpreadsheet,
  spreadsheetColumnName,
  workbookCharacterCount,
  worksheetRows,
  worksheetExtent,
} from "../services/office";
import { countCharacters } from "../services/content";
import type { WorkspaceTab } from "../types/workspace";
import type { WorkBook } from "xlsx";

type OfficePreviewProps = {
  tab: WorkspaceTab;
  onCharacterCount: (tabId: string, count: number) => void;
};

function WordPreview({ tab, onCharacterCount }: OfficePreviewProps) {
  const [html, setHtml] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void mammoth.convertToHtml(
      { arrayBuffer: dataUrlToArrayBuffer(tab.dataUrl ?? "") },
      {
        convertImage: mammoth.images.imgElement((image: { contentType: string; read: (encoding: string) => Promise<string> }) =>
          image.read("base64").then((base64) => ({ src: `data:${image.contentType};base64,${base64}` })),
        ),
      },
    ).then((result) => {
      if (cancelled) return;
      const sanitized = DOMPurify.sanitize(result.value, {
        USE_PROFILES: { html: true },
        FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "base"],
        FORBID_ATTR: ["srcdoc"],
      });
      setHtml(sanitized);
      const document = new DOMParser().parseFromString(sanitized, "text/html");
      onCharacterCount(tab.id, countCharacters(document.body.textContent ?? ""));
      setMessages(result.messages
        .map((message) => message.message)
        .filter((message) => !/^Unrecognised paragraph style:/i.test(message)));
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "无法解析 Word 文件。");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [onCharacterCount, tab.dataUrl, tab.id]);

  if (loading) return <div className="renderer-loading"><LoaderCircle className="spin" size={18} /> 正在解析 Word 文档</div>;
  if (error) return <div className="preview-error"><AlertTriangle size={20} /><div><strong>无法显示 Word 文档</strong><span>{error}</span></div></div>;

  return (
    <div className="word-preview-shell">
      {messages.length > 0 && <div className="office-warning" title={messages.join("\n")}><AlertTriangle size={12} /> 部分格式未完全还原</div>}
      <article className="word-document" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function SpreadsheetPreview({ tab, onCharacterCount }: OfficePreviewProps) {
  const [workbook, setWorkbook] = useState<WorkBook | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const next = readSpreadsheet(tab.dataUrl ?? "");
      setWorkbook(next);
      onCharacterCount(tab.id, workbookCharacterCount(next));
      setSheetName((current) => next.SheetNames.includes(current) ? current : next.SheetNames[0] ?? "");
      setError("");
    } catch (reason) {
      setWorkbook(null);
      setError(reason instanceof Error ? reason.message : "无法解析 Excel 文件。");
    }
  }, [onCharacterCount, tab.dataUrl, tab.id]);

  const rows = useMemo(() => workbook && sheetName ? worksheetRows(workbook, sheetName) : [], [sheetName, workbook]);
  const extent = workbook ? worksheetExtent(workbook, sheetName) : { rows: 0, columns: 0 };
  const width = rows[0]?.length ?? 0;
  const rowLimit = width ? Math.min(MAX_SHEET_ROWS, Math.max(1, Math.floor(MAX_SHEET_CELLS / width))) : MAX_SHEET_ROWS;
  const visibleRows = rows.slice(0, rowLimit);

  if (error) return <div className="preview-error"><AlertTriangle size={20} /><div><strong>无法显示 Excel 文件</strong><span>{error}</span></div></div>;
  if (!workbook) return <div className="renderer-loading"><LoaderCircle className="spin" size={18} /> 正在解析 Excel 工作簿</div>;
  if (!sheetName) return <div className="unsupported-preview"><FileQuestion size={28} /><strong>工作簿中没有工作表</strong></div>;

  return (
    <div className="excel-preview">
      <div className="excel-toolbar">
        <div className="sheet-tabs" role="tablist" aria-label="工作表">
          {workbook.SheetNames.map((name) => (
            <button className={name === sheetName ? "active" : ""} role="tab" aria-selected={name === sheetName} key={name} onClick={() => setSheetName(name)}>{name}</button>
          ))}
        </div>
        <span>{extent.rows.toLocaleString()} 行</span>
        <span>{extent.columns.toLocaleString()} 列</span>
        {(extent.rows > visibleRows.length || extent.columns > width) && <span className="excel-limit">当前显示前 {visibleRows.length.toLocaleString()} 行、{width.toLocaleString()} 列</span>}
      </div>
      <div className="excel-table-wrap">
        <table>
          <thead><tr><th className="excel-row-number excel-corner" />{Array.from({ length: width }, (_, index) => <th key={index}>{spreadsheetColumnName(index)}</th>)}</tr></thead>
          <tbody>
            {visibleRows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <th className="excel-row-number">{rowIndex + 1}</th>
                {row.map((cell, columnIndex) => <td className={cell === "" ? "empty" : ""} key={columnIndex} title={cell || "空值"} onDoubleClick={() => void navigator.clipboard.writeText(cell)}>{cell || <span>—</span>}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="office-footnote">只读预览 · 双击单元格可复制完整内容</div>
    </div>
  );
}

export default function OfficeRenderer({ tab, onCharacterCount }: OfficePreviewProps) {
  return tab.mediaKind === "word"
    ? <WordPreview tab={tab} onCharacterCount={onCharacterCount} />
    : <SpreadsheetPreview tab={tab} onCharacterCount={onCharacterCount} />;
}
