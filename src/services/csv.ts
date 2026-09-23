import Papa from "papaparse";

export type ParsedCsv = {
  records: string[][];
  delimiter: string;
  errors: string[];
};

export type CsvTable = {
  columns: string[];
  rows: string[][];
  totalRows: number;
  totalColumns: number;
  truncated: boolean;
};

export function parseCsv(content: string): ParsedCsv {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?|\n/g, "\n");
  const result = Papa.parse<string[]>(normalized, {
    skipEmptyLines: "greedy",
    newline: "\n",
  });

  return {
    records: result.data.map((row) => row.map((cell) => String(cell ?? ""))),
    delimiter: result.meta.delimiter || ",",
    errors: result.errors.map((error) => `第 ${typeof error.row === "number" ? error.row + 1 : "?"} 行：${error.message}`),
  };
}

function uniqueColumnNames(values: string[], width: number) {
  const counts = new Map<string, number>();
  return Array.from({ length: width }, (_, index) => {
    const base = values[index]?.trim() || `列 ${index + 1}`;
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

export function toCsvTable(records: string[][], firstRowIsHeader: boolean): CsvTable {
  if (!records.length) return { columns: [], rows: [], totalRows: 0, totalColumns: 0, truncated: false };
  const totalColumns = records.reduce((width, row) => Math.max(width, row.length), 0);
  const width = Math.min(totalColumns, 200);
  const totalRows = Math.max(0, records.length - (firstRowIsHeader ? 1 : 0));
  const rowLimit = Math.min(2000, Math.floor(50000 / Math.max(1, width)));
  const columns = firstRowIsHeader
    ? uniqueColumnNames(records[0], width)
    : Array.from({ length: width }, (_, index) => `列 ${index + 1}`);
  const offset = firstRowIsHeader ? 1 : 0;
  const sourceRows = records.slice(offset, offset + rowLimit);
  return {
    columns,
    totalRows,
    totalColumns,
    truncated: totalRows > sourceRows.length || totalColumns > width,
    rows: sourceRows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? "")),
  };
}
