import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { setSetting } from "@/lib/api";

export const DEFAULT_SEARCH_SHORTCUT = "Mod+K";
export const SEARCH_SHORTCUT_EVENT = "growlog:search-shortcut-changed";
const STORAGE_KEY = "growlog-search-shortcut";
const VERSION_KEY = "growlog-search-shortcut-version";
const SHORTCUT_VERSION = "3";
let shortcutRecording = false;

export function setShortcutRecording(value: boolean) {
  shortcutRecording = value;
}

export function isShortcutRecording() {
  return shortcutRecording;
}

export interface ParsedShortcut {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function normalizeKey(key: string) {
  if (key === " " || key === "Spacebar") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function parseShortcut(value: string): ParsedShortcut | null {
  const parts = value
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  let mod = false;
  let alt = false;
  let shift = false;
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "ctrl" || lower === "control" || lower === "meta" || lower === "cmd" || lower === "⌘") {
      mod = true;
    } else if (lower === "alt" || lower === "option" || lower === "⌥") {
      alt = true;
    } else if (lower === "shift" || lower === "⇧") {
      shift = true;
    } else {
      key = normalizeKey(part);
    }
  }
  if (!key || (!mod && !alt)) return null;
  return { mod, alt, shift, key };
}

export function shortcutFromEvent(event: KeyboardEvent): string | null {
  if (["Control", "Meta", "Alt", "Shift"].includes(event.key)) return null;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod && !event.altKey) return null;
  const parts: string[] = [];
  if (mod) parts.push("Mod");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(normalizeKey(event.key));
  return parts.join("+");
}

export function shortcutMatches(event: KeyboardEvent, value: string) {
  const shortcut = parseShortcut(value);
  if (!shortcut) return false;
  const mod = event.ctrlKey || event.metaKey;
  return (
    shortcut.mod === mod &&
    shortcut.alt === event.altKey &&
    shortcut.shift === event.shiftKey &&
    shortcut.key.toLowerCase() === normalizeKey(event.key).toLowerCase()
  );
}

function isMac() {
  return navigator.userAgent.includes("Mac");
}

export function formatShortcut(value: string) {
  const shortcut = parseShortcut(value);
  if (!shortcut) return value;
  const parts: string[] = [];
  if (shortcut.mod) parts.push(isMac() ? "⌘" : "Ctrl");
  if (shortcut.alt) parts.push(isMac() ? "⌥" : "Alt");
  if (shortcut.shift) parts.push(isMac() ? "⇧" : "Shift");
  parts.push(shortcut.key);
  return parts.join("+");
}

export function getSearchShortcut() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (localStorage.getItem(VERSION_KEY) !== SHORTCUT_VERSION) {
    // Migrate the previous default, but keep a deliberately custom shortcut.
    if (!stored || stored === "Mod+Alt+K" || stored === "Mod+K") {
      localStorage.setItem(STORAGE_KEY, DEFAULT_SEARCH_SHORTCUT);
    }
    localStorage.setItem(VERSION_KEY, SHORTCUT_VERSION);
  }
  const current = localStorage.getItem(STORAGE_KEY);
  return current && parseShortcut(current) ? current : DEFAULT_SEARCH_SHORTCUT;
}

export async function saveSearchShortcut(value: string) {
  const shortcut = parseShortcut(value) ? value : DEFAULT_SEARCH_SHORTCUT;
  localStorage.setItem(STORAGE_KEY, shortcut);
  localStorage.setItem(VERSION_KEY, SHORTCUT_VERSION);
  await setSetting("search_shortcut", shortcut).catch(() => undefined);
  void emit(SEARCH_SHORTCUT_EVENT, shortcut).catch(() => undefined);
  return shortcut;
}

export function listenSearchShortcut(
  handler: (shortcut: string) => void,
): Promise<UnlistenFn> {
  return listen<string>(SEARCH_SHORTCUT_EVENT, (event) => {
    if (event.payload && parseShortcut(event.payload)) {
      handler(event.payload);
    }
  });
}
