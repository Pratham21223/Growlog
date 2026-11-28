import { getCurrentWebview } from "@tauri-apps/api/webview";

const STORAGE_KEY = "growlog-font-scale";

export const FONT_SCALES = [
  { value: 1, label: "Small" },
  { value: 1.1, label: "Medium" },
  { value: 1.2, label: "Large" },
] as const;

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
  try {
    await getCurrentWebview().setZoom(scale);
  } catch {
    // The browser preview has no Tauri webview; the stored value still applies
    // the next time the desktop window is opened.
  }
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
