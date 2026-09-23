import { describe, expect, it } from "vitest";
import {
  normalizeUiScale,
  normalizeSidebarWidth,
  normalizeSplitRatio,
  SIDEBAR_WIDTH_DEFAULT,
  SPLIT_RATIO_DEFAULT,
  uiScaleDeltaForShortcut,
  UI_SCALE_STEP,
} from "./ui";

describe("normalizeUiScale", () => {
  it("clamps and rounds interface scale values", () => {
    expect(normalizeUiScale(0.2)).toBe(0.8);
    expect(normalizeUiScale(1.06)).toBe(1.1);
    expect(normalizeUiScale(2)).toBe(1.4);
    expect(normalizeUiScale(Number.NaN)).toBe(1);
  });
});

describe("layout normalization", () => {
  it("keeps sidebar width and split ratio within usable limits", () => {
    expect(normalizeSidebarWidth(100)).toBe(220);
    expect(normalizeSidebarWidth(999)).toBe(480);
    expect(normalizeSidebarWidth(Number.NaN)).toBe(SIDEBAR_WIDTH_DEFAULT);
    expect(normalizeSplitRatio(0.1)).toBe(0.25);
    expect(normalizeSplitRatio(0.9)).toBe(0.75);
    expect(normalizeSplitRatio(Number.NaN)).toBe(SPLIT_RATIO_DEFAULT);
  });
});

describe("uiScaleDeltaForShortcut", () => {
  it("recognizes the macOS plus and minus shortcuts", () => {
    expect(uiScaleDeltaForShortcut({ key: "+", metaKey: true, ctrlKey: false })).toBe(UI_SCALE_STEP);
    expect(uiScaleDeltaForShortcut({ key: "=", metaKey: true, ctrlKey: false })).toBe(UI_SCALE_STEP);
    expect(uiScaleDeltaForShortcut({ key: "-", metaKey: true, ctrlKey: false })).toBe(-UI_SCALE_STEP);
    expect(uiScaleDeltaForShortcut({ key: "Unidentified", code: "Equal", metaKey: true, ctrlKey: false })).toBe(UI_SCALE_STEP);
    expect(uiScaleDeltaForShortcut({ key: "Unidentified", code: "Minus", metaKey: true, ctrlKey: false })).toBe(-UI_SCALE_STEP);
  });

  it("does not change scale without a command modifier", () => {
    expect(uiScaleDeltaForShortcut({ key: "+", metaKey: false, ctrlKey: false })).toBe(0);
  });
});
