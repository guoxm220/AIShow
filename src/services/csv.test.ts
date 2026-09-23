import { describe, expect, it } from "vitest";
import { parseCsv, toCsvTable } from "./csv";

describe("CSV parsing", () => {
  it("parses quoted commas, line breaks, and empty cells", () => {
    const parsed = parseCsv('name,note,value\nAlpha,"one, two",10\nBeta,"two\nlines",');
    expect(parsed.records).toEqual([
      ["name", "note", "value"],
      ["Alpha", "one, two", "10"],
      ["Beta", "two\nlines", ""],
    ]);
  });

  it("removes a UTF-8 BOM and detects semicolon delimiters", () => {
    const parsed = parseCsv("\uFEFF名称;数值\nHBM;12");
    expect(parsed.delimiter).toBe(";");
    expect(parsed.records[0]).toEqual(["名称", "数值"]);
  });

  it("keeps rows separate when a file mixes CRLF and LF endings", () => {
    const parsed = parseCsv("name,value\r\nAlpha,1\r\nBeta,2\nGamma,3\n");
    expect(parsed.records).toEqual([
      ["name", "value"],
      ["Alpha", "1"],
      ["Beta", "2"],
      ["Gamma", "3"],
    ]);
  });

  it("creates stable names for blank and duplicate headers", () => {
    const table = toCsvTable([["name", "", "name"], ["A", "B", "C"]], true);
    expect(table.columns).toEqual(["name", "列 2", "name (2)"]);
    expect(table.rows).toEqual([["A", "B", "C"]]);
  });

  it("can show the first record as data", () => {
    const table = toCsvTable([["A", "B"], ["1", "2"]], false);
    expect(table.columns).toEqual(["列 1", "列 2"]);
    expect(table.rows).toHaveLength(2);
  });
});

describe('bounded CSV previews', () => {
  it('handles 200000 short rows without argument overflow', () => {
    const table = toCsvTable(parseCsv('a\n'.repeat(200000)).records, true);
    expect(table.totalRows).toBe(199999);
    expect(table.rows).toHaveLength(2000);
    expect(table.truncated).toBe(true);
  });
  it('bounds wide and ragged tables before allocating padded rows', () => {
    const table = toCsvTable([Array(1000).fill('header'), ...Array.from({length:3000},()=>['x'])], true);
    expect(table.totalColumns).toBe(1000);
    expect(table.columns).toHaveLength(200);
    expect(table.rows.length * table.columns.length).toBeLessThanOrEqual(50000);
    expect(table.truncated).toBe(true);
  });
});
