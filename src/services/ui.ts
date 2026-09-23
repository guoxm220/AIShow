export const UI_SCALE_MIN = 0.8;
export const UI_SCALE_MAX = 1.4;
export const UI_SCALE_STEP = 0.1;
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 480;
export const SIDEBAR_WIDTH_DEFAULT = 280;
export const SPLIT_RATIO_MIN = 0.25;
export const SPLIT_RATIO_MAX = 0.75;
export const SPLIT_RATIO_DEFAULT = 0.5;

export function normalizeUiScale(value: number) {
  const finiteValue = Number.isFinite(value) ? value : 1;
  return Number(Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, finiteValue)).toFixed(1));
}

export function normalizeSidebarWidth(value: number) {
  const finiteValue = Number.isFinite(value) ? value : SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, finiteValue)));
}

export function normalizeSplitRatio(value: number) {
  const finiteValue = Number.isFinite(value) ? value : SPLIT_RATIO_DEFAULT;
  return Number(Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, finiteValue)).toFixed(3));
}

type UiScaleShortcutEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey"> &
  Partial<Pick<KeyboardEvent, "code">>;

export function uiScaleDeltaForShortcut(event: UiScaleShortcutEvent) {
  if (!event.metaKey && !event.ctrlKey) return 0;
  if (event.key === "+" || event.key === "=" || event.code === "Equal" || event.code === "NumpadAdd") {
    return UI_SCALE_STEP;
  }
  if (event.key === "-" || event.code === "Minus" || event.code === "NumpadSubtract") {
    return -UI_SCALE_STEP;
  }
  return 0;
}
