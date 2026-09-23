import { describe, expect, it } from "vitest";
import { countCharacters } from "./content";

describe("content helpers", () => {
  it("counts Unicode characters instead of UTF-16 code units", () => {
    expect(countCharacters("中文 A😀")).toBe(5);
  });
});
