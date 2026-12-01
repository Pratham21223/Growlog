import { getCurrentWebview } from "@tauri-apps/api/webview";

const STORAGE_KEY = "growlog-font-scale";

export const FONT_SCALE_EVENT = "growlog-font-scale-changed";

export const FONT_SCALES = [
  { value: 1, label: "Small" },
  { value: 1.1, label: "Medium" },
  { value: 1.2, label: "Large" },
  { value: 1.3, label: "Extra Large" },
] as const;

export type FontScale = (typeof FONT_SCALES)[number]["value"];

export function storedFontScale() {
  const value = Number(localStorage.getItem(STORAGE_KEY));
  if (!Number.isFinite(value) || value < 0.9 || value > 1.4) return 1.1;
  return FONT_SCALES.reduce((nearest, option) =>
    Math.abs(option.value - value) < Math.abs(nearest - value)
      ? option.value
      : nearest,
  1.1);
}

export async function applyFontScale(scale: number, persist = true) {
  if (persist) localStorage.setItem(STORAGE_KEY, String(scale));
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<number>(FONT_SCALE_EVENT, { detail: scale }),
    );
  }
  try {
    await getCurrentWebview().setZoom(scale);
  } catch {
    // The browser preview has no Tauri webview; the stored value still applies
    // the next time the desktop window is opened.
  }
}

/** Steps through the text-size presets. Used by Ctrl/Cmd + wheel. */
export function cycleFontScale(direction: 1 | -1) {
  const current = storedFontScale();
  const index = FONT_SCALES.findIndex((option) => option.value === current);
  const nextIndex = Math.min(
    FONT_SCALES.length - 1,
    Math.max(0, (index < 0 ? 1 : index) + direction),
  );
  const next = FONT_SCALES[nextIndex];
  void applyFontScale(next.value);
  return next.value;
}

export function initFontScale() {
  void applyFontScale(storedFontScale(), false);
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    const value = Number(event.newValue);
    if (Number.isFinite(value) && value >= 0.9 && value <= 1.4) {
      void applyFontScale(value, false);
    }
  });
}
