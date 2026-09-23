import { describe, expect, it } from "vitest";
import { utils, write } from "xlsx";
import { dataUrlToArrayBuffer, readSpreadsheet, spreadsheetColumnName, workbookCharacterCount, worksheetRows } from "./office";

describe("Office helpers", () => {
  it("decodes base64 data URLs", () => {
    expect(Array.from(new Uint8Array(dataUrlToArrayBuffer("data:application/octet-stream;base64,QUJD")))).toEqual([65, 66, 67]);
  });

  it("reads workbook sheets as formatted rows", () => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([["名称", "数值"], ["HBM", 12]]), "数据");
    const bytes = write(workbook, { type: "base64", bookType: "xlsx" });
    const parsed = readSpreadsheet(`data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${bytes}`);
    expect(parsed.SheetNames).toEqual(["数据"]);
    expect(worksheetRows(parsed, "数据")).toEqual([["名称", "数值"], ["HBM", "12"]]);
    expect(workbookCharacterCount(parsed)).toBe(9);
  });

  it("produces spreadsheet column labels", () => {
    expect([0, 25, 26, 27, 701].map(spreadsheetColumnName)).toEqual(["A", "Z", "AA", "AB", "ZZ"]);
  });
});

describe('spreadsheet truncation metadata', () => {
  it('retains the original extent after limiting rows and columns', async () => {
    const { worksheetExtent } = await import('./office');
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, {'!ref':'A1:GS3000',A1:{t:'s',v:'first'},GS3000:{t:'s',v:'last'}},'large');
    expect(worksheetExtent(workbook,'large')).toEqual({rows:3000,columns:201});
    const rows=worksheetRows(workbook,'large');
    expect(rows.length).toBeLessThanOrEqual(2000);
    expect(rows[0].length).toBe(200);
    expect(rows.length*rows[0].length).toBeLessThanOrEqual(50000);
  });
});
