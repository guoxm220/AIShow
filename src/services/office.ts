import { read, utils, type CellObject, type WorkBook } from "xlsx";
import { countCharacters } from "./content";

export const MAX_SHEET_ROWS = 2_000;
export const MAX_SHEET_COLUMNS = 200;
export const MAX_SHEET_CELLS = 50_000;

export function dataUrlToArrayBuffer(dataUrl: string) {
  const separator = dataUrl.indexOf(",");
  if (separator < 0) throw new Error("无效的本地文件数据。");
  const metadata = dataUrl.slice(0, separator);
  const payload = dataUrl.slice(separator + 1);
  const binary = metadata.includes(";base64") ? atob(payload) : decodeURIComponent(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function readSpreadsheet(dataUrl: string): WorkBook {
  return read(dataUrlToArrayBuffer(dataUrl), {
    type: "array",
    cellDates: true,
    cellFormula: true,
  });
}

export function worksheetExtent(workbook: WorkBook, sheetName: string) {
  const ref = workbook.Sheets[sheetName]?.["!ref"];
  if (!ref) return { rows: 0, columns: 0 };
  const range = utils.decode_range(ref);
  return { rows: range.e.r - range.s.r + 1, columns: range.e.c - range.s.c + 1 };
}

export function worksheetRows(workbook: WorkBook, sheetName: string) {
  const worksheet = workbook.Sheets[sheetName];
  if (!worksheet) return [] as string[][];
  const sourceRange = worksheet["!ref"] ? utils.decode_range(worksheet["!ref"]) : null;
  const range = sourceRange
    ? {
        s: sourceRange.s,
        e: {
          r: Math.min(sourceRange.e.r, sourceRange.s.r + Math.min(MAX_SHEET_ROWS, Math.floor(MAX_SHEET_CELLS / Math.min(MAX_SHEET_COLUMNS, sourceRange.e.c - sourceRange.s.c + 1))) - 1),
          c: Math.min(sourceRange.e.c, sourceRange.s.c + MAX_SHEET_COLUMNS - 1),
        },
      }
    : undefined;
  const source = utils.sheet_to_json<unknown[]>(worksheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
    dateNF: "yyyy-mm-dd",
    range,
  });
  const rows = source.map((row) => row.slice(0, MAX_SHEET_COLUMNS).map((cell) => String(cell ?? "")));
  while (rows.length && rows[rows.length - 1].every((cell) => cell === "")) rows.pop();
  const width = Math.min(MAX_SHEET_COLUMNS, Math.max(0, ...rows.map((row) => row.length)));
  return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ""));
}

export function workbookCharacterCount(workbook: WorkBook) {
  return workbook.SheetNames.reduce((total, sheetName) => {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) return total;
    return total + Object.entries(worksheet).reduce((sheetTotal, [address, value]) => {
      if (address.startsWith("!")) return sheetTotal;
      const cell = value as CellObject;
      const text = cell.w ?? String(cell.v ?? "");
      return sheetTotal + countCharacters(text);
    }, 0);
  }, 0);
}

export function spreadsheetColumnName(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}
