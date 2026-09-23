import { describe, expect, it } from "vitest";
import { languageFor } from "./CodeEditor";

describe("CodeEditor language detection", () => {
  it.each(["py", "pyi", "java", "c", "cpp", "rs", "sql", "xml", "yaml", "yml"])(
    "registers syntax support for .%s",
    async (extension) => expect(Array.isArray(await languageFor(extension))).toBe(false),
  );

  it("falls back to plain text for unknown extensions", async () => {
    expect(await languageFor("txt")).toEqual([]);
  });
});
