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

const STORAGE_KEY = "growlog-theme";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

function initialTheme(): Theme {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "light" || saved === "dark") return saved;
  // Migrate an old "system" preference to an explicit choice once.
  if (saved === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(initialTheme);

  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem(STORAGE_KEY, theme);
    void setSetting("theme", theme).catch(() => {
      // Settings are a convenience cache; the local theme still applies.
    });
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    void emit("growlog:theme-changed", next).catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<Theme>("growlog:theme-changed", (event) => {
      if (event.payload === "light" || event.payload === "dark") {
        setThemeState(event.payload);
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

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  return context ?? { theme: "dark" as Theme, setTheme: () => undefined };
}
