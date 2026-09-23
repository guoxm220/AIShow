import { describe, expect, it } from "vitest";
import { asApiError, parentPath, resolveRelative } from "./workspace";

describe("workspace path helpers", () => {
  it("resolves assets relative to the current document", () => {
    expect(resolveRelative("reports/2026", "../assets/chart.png")).toBe(
      "reports/assets/chart.png",
    );
  });

  it("rejects remote, absolute, and escaping asset paths", () => {
    expect(resolveRelative("reports", "https://example.com/a.png")).toBeNull();
    expect(resolveRelative("reports", "/etc/passwd")).toBeNull();
    expect(resolveRelative("", "../secret.txt")).toBeNull();
    expect(resolveRelative("reports", "%E0%A4%A")).toBeNull();
  });

  it("finds a document parent", () => {
    expect(parentPath("reports/2026/report.md")).toBe("reports/2026");
    expect(parentPath("report.md")).toBe("");
  });
});

describe("API errors", () => {
  it("preserves structured backend failures", () => {
    expect(asApiError({ code: "REVISION_CONFLICT", message: "Changed" })).toEqual({
      code: "REVISION_CONFLICT",
      message: "Changed",
    });
  });

  it("falls back for unknown failures", () => {
    expect(asApiError(null).code).toBe("UNKNOWN_ERROR");
  });
});
