import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { setSetting } from "@/lib/api";
import { emit, listen } from "@tauri-apps/api/event";

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "auto";

const STORAGE_KEY = "growlog-theme";

// Daylight is intentionally a simple local schedule. No location, network,
// or astronomy is involved.
const LIGHT_FROM_HOUR = 7;
const DARK_FROM_HOUR = 17;

interface ThemeContextValue {
  /** The palette currently in use. With `auto`, this follows the clock. */
  theme: Theme;
  /** What the user picked: light, dark, or the 7:00–17:00 schedule. */
  preference: ThemePreference;
  setTheme: (theme: Theme) => void;
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

function autoThemeForNow(): Theme {
  const hour = new Date().getHours();
  return hour >= LIGHT_FROM_HOUR && hour < DARK_FROM_HOUR ? "light" : "dark";
}

function isPreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "auto";
}

function initialPreference(): ThemePreference {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (isPreference(saved)) return saved;
  // Older builds stored the resolved system preference under "system".
  if (saved === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(
    initialPreference,
  );
  const [autoTheme, setAutoTheme] = useState<Theme>(autoThemeForNow);

  const theme: Theme = preference === "auto" ? autoTheme : preference;

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, preference);
    void setSetting("theme", preference).catch(() => {
      // Settings are a convenience cache; the local preference still applies.
    });
  }, [preference]);

  useEffect(() => {
    if (preference !== "auto") return;
    const update = () => setAutoTheme(autoThemeForNow());
    update();
    const interval = window.setInterval(update, 60_000);
    return () => window.clearInterval(interval);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    if (next === "auto") setAutoTheme(autoThemeForNow());
    setPreferenceState(next);
    void emit("growlog:theme-changed", next).catch(() => undefined);
  }, []);

  const setTheme = useCallback(
    (next: Theme) => setPreference(next),
    [setPreference],
  );

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<ThemePreference>("growlog:theme-changed", (event) => {
      if (isPreference(event.payload)) {
        if (event.payload === "auto") setAutoTheme(autoThemeForNow());
        setPreferenceState(event.payload);
      }
    })
      .then((dispose) => {
        if (active) unlisten = dispose;
        else dispose();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const value = useMemo(
    () => ({ theme, preference, setTheme, setPreference }),
    [preference, setPreference, setTheme, theme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return (
    useContext(ThemeContext) ?? {
      theme: "dark" as Theme,
      preference: "dark" as ThemePreference,
      setTheme: () => undefined,
      setPreference: () => undefined,
    }
  );
}
