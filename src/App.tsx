import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  CalendarDays,
  Boxes,
  ChevronLeft,
  Grid3X3,
  Leaf,
  Menu,
  Moon,
  NotebookPen,
  Search,
  Settings,
  Sun,
  SunMoon,
} from "lucide-react";
import { refreshSchedule, takePendingOpenNote } from "@/lib/api";
import { navigate, useHashRoute, type PageKey } from "@/lib/router";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { ToastProvider, useToast } from "@/lib/toast";
import { todayISO } from "@/lib/dates";
import { isCurrentWindow, listenForTaskChanges, notifyTasksChanged } from "@/lib/sync";
import {
  formatShortcut,
  getSearchShortcut,
  isShortcutRecording,
  listenSearchShortcut,
  shortcutMatches,
} from "@/lib/searchShortcut";
import { cn } from "@/lib/utils";
import { TodayPage } from "@/pages/TodayPage";
import { Spinner } from "@/components/ui";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SearchPalette } from "@/components/SearchPalette";
import { NamePrompt } from "@/components/NamePrompt";
import { WindowBar } from "@/components/WindowBar";
import { MobileScrollRail } from "@/components/MobileScrollRail";
import { isMobile } from "@/lib/platform";
import { cycleFontScale } from "@/lib/appearance";

const CalendarPage = lazy(() =>
  import("@/pages/CalendarPage").then((module) => ({
    default: module.CalendarPage,
  })),
);
const ActivityPage = lazy(() =>
  import("@/pages/ActivityPage").then((module) => ({
    default: module.ActivityPage,
  })),
);
const RecurringPage = lazy(() =>
  import("@/pages/RecurringPage").then((module) => ({
    default: module.RecurringPage,
  })),
);
const ScopesPage = lazy(() =>
  import("@/pages/ScopesPage").then((module) => ({
    default: module.ScopesPage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
const VaultPage = lazy(() =>
  import("@/pages/VaultPage").then((module) => ({ default: module.VaultPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 15_000,
      // Release inactive query data sooner. Without this, every page and
      // search the user visits stays cached for the default five minutes.
      gcTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const NAME_KEY = "growlog-user-name";
const SIDEBAR_KEY = "growlog-sidebar-open";
const TITLE_EVENT = "growlog:window-title";

const PAGE_TITLES: Record<PageKey, string> = {
  today: "Today",
  calendar: "Calendar",
  activity: "Activity",
  vault: "Vault",
  scopes: "Scopes",
  recurring: "Recurring",
  settings: "Settings",
};

const NAV_ITEMS: {
  key: PageKey;
  label: string;
  icon: typeof CalendarDays;
}[] = [
  { key: "today", label: "Today", icon: Leaf },
  { key: "calendar", label: "Calendar", icon: CalendarDays },
  { key: "activity", label: "Activity", icon: Grid3X3 },
  { key: "vault", label: "Vault", icon: NotebookPen },
  { key: "scopes", label: "Scopes", icon: Boxes },
  { key: "settings", label: "Settings", icon: Settings },
];

function Sidebar({
  page,
  onSearch,
  name,
  searchShortcut,
  onNavigate,
}: {
  page: PageKey;
  onSearch: () => void;
  name: string;
  searchShortcut: string;
  onNavigate?: () => void;
}) {
  const { theme, preference, setPreference } = useTheme();

  return (
    <aside className="flex h-full w-[248px] shrink-0 flex-col border-r border-line bg-surface/70 px-3 py-4 backdrop-blur">
      <button
        type="button"
        onClick={() => {
          navigate("today");
          onNavigate?.();
        }}
        className="flex items-center gap-2.5 rounded-xl px-2 py-1 text-left"
      >
        <img
          src="/growlog-icon.png"
          alt=""
          className="h-9 w-9 rounded-xl shadow-sm"
        />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold tracking-tight text-ink">
            Growlog
          </div>
          <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-faint">
            {name ? `${name}'s OS` : "Personal OS"}
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onSearch();
          onNavigate?.();
        }}
        className="mt-5 flex w-full items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-medium text-muted transition hover:border-line-strong hover:text-ink"
      >
        <span className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5" />
          Search
        </span>
        <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] text-faint">
          {formatShortcut(searchShortcut)}
        </span>
      </button>

      <nav className="mt-4 flex flex-1 flex-col gap-1" aria-label="Main">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = page === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                navigate(item.key);
                onNavigate?.();
              }}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition",
                isActive
                  ? "bg-accent-soft text-accent-strong"
                  : "text-muted hover:bg-surface-2 hover:text-ink",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0",
                  isActive ? "text-accent" : "text-faint group-hover:text-muted",
                )}
                strokeWidth={1.9}
              />
              <span className="flex-1 truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-4 border-t border-line pt-3">
        <div className="flex items-center justify-between px-1 pb-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
            Theme
          </span>
          <span className="text-[10px] text-faint">
            {preference === "auto"
              ? `Auto · ${theme === "dark" ? "Dark" : "Light"}`
              : theme === "dark"
                ? "Dark"
                : "Light"}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-canvas p-1">
          {(
            [
              { value: "light", icon: Sun, label: "Light" },
              { value: "dark", icon: Moon, label: "Dark" },
              { value: "auto", icon: SunMoon, label: "Auto" },
            ] as const
          ).map(({ value, icon: Icon, label }) => (
            <button
              key={value}
              type="button"
              aria-label={`${label} theme`}
              aria-pressed={preference === value}
              onClick={() => setPreference(value)}
              className={cn(
                "flex h-7 items-center justify-center gap-1.5 rounded-lg text-[11px] font-medium transition",
                preference === value
                  ? "bg-surface text-ink shadow-sm ring-1 ring-line"
                  : "text-muted hover:text-ink",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}

function Page({
  page,
  name,
  onNameChange,
}: {
  page: PageKey;
  name: string;
  onNameChange: (name: string) => void;
}) {
  switch (page) {
    case "today":
      return <TodayPage name={name} />;
    case "calendar":
      return <CalendarPage />;
    case "activity":
      return <ActivityPage />;
    case "recurring":
      return <RecurringPage />;
    case "vault":
      return (
        <Suspense
          fallback={
            <div className="mx-auto w-full max-w-[900px] px-6 py-8">
              <Spinner label="Opening vault…" />
            </div>
          }
        >
          <VaultPage />
        </Suspense>
      );
    case "scopes":
      return <ScopesPage />;
    case "settings":
      return <SettingsPage name={name} onNameChange={onNameChange} />;
    default:
      return <TodayPage name={name} />;
  }
}

function Shell() {
  const { page } = useHashRoute();
  const queryClient = useQueryClient();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchShortcut, setSearchShortcut] = useState(getSearchShortcut);
  const [detailTitle, setDetailTitle] = useState("");
  const [name, setName] = useState(
    () => localStorage.getItem(NAME_KEY)?.trim() ?? "",
  );
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !isMobile && localStorage.getItem(SIDEBAR_KEY) !== "0",
  );
  // Narrow desktop windows (e.g. side-by-side multitasking) use the same
  // overlay sidebar as mobile so the page keeps its full width.
  const [narrow, setNarrow] = useState(
    () => !isMobile && window.innerWidth < 860,
  );
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const { pushToast } = useToast();
  const tipShown = useRef(false);
  const mainScrollRef = useRef<HTMLElement>(null);
  const saveName = useCallback((value: string) => {
    const trimmed = value.trim();
    localStorage.setItem(NAME_KEY, trimmed);
    setName(trimmed);
  }, []);
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      localStorage.setItem(SIDEBAR_KEY, open ? "0" : "1");
      return !open;
    });
  }, []);

  const windowTitle = detailTitle || PAGE_TITLES[page] || "Growlog";
  const overlaySidebar = isMobile || narrow;

  useEffect(() => {
    if (isMobile) return;
    const query = window.matchMedia("(max-width: 859px)");
    const update = () => {
      setNarrow(query.matches);
      if (query.matches) setSidebarOpen(false);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setDetailTitle("");
  }, [page]);

  useEffect(() => {
    const onTitle = (event: Event) => {
      const value = (event as CustomEvent<string>).detail;
      setDetailTitle(typeof value === "string" ? value.trim() : "");
    };
    window.addEventListener(TITLE_EVENT, onTitle);
    return () => window.removeEventListener(TITLE_EVENT, onTitle);
  }, []);

  useEffect(() => {
    document.title = `${windowTitle} — Growlog`;
    void getCurrentWindow()
      .setTitle(document.title)
      .catch(() => undefined);
  }, [windowTitle]);

  useEffect(() => {
    let disposed = false;
    const openNote = (id: string) => {
      if (!disposed) navigate("vault", { note: id });
    };
    const checkPending = () => {
      void takePendingOpenNote()
        .then((id) => {
          if (id) openNote(id);
        })
        .catch(() => undefined);
    };
    checkPending();
    const unlisten = listen<string>("growlog:open-note", (event) => {
      if (event.payload) openNote(event.payload);
    });
    const unlistenRoute = listen<string>("growlog:navigate", (event) => {
      if (event.payload?.startsWith("#/")) {
        window.location.hash = event.payload;
      }
    });
    // Android delivers VIEW intents through MainActivity. Poll the small
    // handoff file so an already-running app opens the selected note.
    const timer = isMobile
      ? window.setInterval(checkPending, 1500)
      : undefined;
    return () => {
      disposed = true;
      if (timer) window.clearInterval(timer);
      void unlisten.then((dispose) => dispose());
      void unlistenRoute.then((dispose) => dispose());
    };
  }, []);

  useEffect(() => {
    if (isMobile) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      cycleFontScale(event.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!isMobile) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        tracking = false;
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='dialog'], .overflow-x-auto",
        )
      ) {
        tracking = false;
        return;
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      if (
        Math.abs(deltaX) < 70 ||
        Math.abs(deltaY) > 60 ||
        Math.abs(deltaX) < Math.abs(deltaY) * 1.4
      ) {
        return;
      }
      if (deltaX > 0 && !sidebarOpen) {
        event.preventDefault();
        toggleSidebar();
      } else if (deltaX < 0 && sidebarOpen) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    const onTouchCancel = () => {
      tracking = false;
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: false });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [isMobile, sidebarOpen, toggleSidebar]);

  useEffect(() => {
    if (!name || tipShown.current || isMobile) return;
    tipShown.current = true;
    const openKey = navigator.userAgent.includes("Mac")
      ? "Cmd+Alt+G"
      : "Ctrl+Alt+G";
    const noteKey = navigator.userAgent.includes("Mac")
      ? "Cmd+Alt+N"
      : "Ctrl+Alt+N";
    const timer = window.setTimeout(() => {
      pushToast(
        `Tip: ${openKey} opens Growlog · ${noteKey} starts a quick note.`,
        "info",
      );
    }, 900);
    return () => window.clearTimeout(timer);
  }, [name, pushToast]);

  useEffect(() => {
    if (!name) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutRecording()) return;
      if (shortcutMatches(event, searchShortcut)) {
        event.preventDefault();
        setSearchOpen((open) => !open);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "b") {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (
          tag === "input" ||
          tag === "textarea" ||
          target?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [name, searchShortcut, toggleSidebar]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenSearchShortcut((value) => setSearchShortcut(value))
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

  useEffect(() => {
    let lastDate = todayISO();
    const refresh = () => {
      void refreshSchedule()
        .then(() => {
          for (const key of ["today", "calendar", "activity", "recurrence"]) {
            void queryClient.invalidateQueries({ queryKey: [key] });
          }
          notifyTasksChanged();
        })
        .catch(() => {
          // The app still works if a schedule refresh fails; the next focus or
          // midnight tick retries.
        });
    };
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      const now = todayISO();
      if (now !== lastDate) {
        lastDate = now;
        refresh();
      }
    }, 30_000);
    const captureListener = listen("capture:saved", () => {
      for (const key of ["today", "scopes", "calendar", "activity", "notes"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    });
    const taskListener = listenForTaskChanges((source) => {
      if (isCurrentWindow(source)) return;
      for (const key of ["today", "tasks", "calendar", "activity", "scopes"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    });
    const syncListener = listen("growlog:sync-updated", () => {
      for (const key of [
        "today",
        "tasks",
        "calendar",
        "activity",
        "scopes",
        "recurrence",
        "notes",
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      notifyTasksChanged();
    });
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
      void captureListener.then((dispose) => dispose());
      void taskListener.then((dispose) => dispose());
      void syncListener.then((dispose) => dispose());
    };
  }, [queryClient]);

  return (
    <div className="window-shell flex h-full min-h-0 flex-col bg-transparent">
      <div
        className={cn(
          "window-frame flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas",
          isMobile
            ? "rounded-none border-0 shadow-none"
            : "rounded-2xl border border-line/70",
        )}
      >
        {isMobile ? (
          <div
            className="shrink-0 border-b border-line/70 bg-surface/70"
            style={{ paddingTop: "env(safe-area-inset-top)" }}
          >
            <div className="flex h-11 items-center gap-2 px-2">
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={sidebarOpen ? "Close menu" : "Open menu"}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
              >
                <Menu className="h-4 w-4" />
              </button>
              <img
                src="/growlog-icon.png"
                alt=""
                className="h-6 w-6 rounded-lg"
              />
              <span className="text-[13px] font-semibold tracking-tight text-ink">
                Growlog
              </span>
            </div>
          </div>
        ) : (
          <WindowBar
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            title={windowTitle}
          />
        )}
        <div className="relative flex min-h-0 flex-1">
          {overlaySidebar && sidebarOpen ? (
            <button
              type="button"
              aria-label="Close menu"
              onClick={toggleSidebar}
              className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[1px]"
            />
          ) : null}
          <div
            inert={!sidebarOpen}
            aria-hidden={!sidebarOpen}
            className={cn(
              "min-h-0 shrink-0 overflow-hidden",
              overlaySidebar
                ? cn(
                    "fixed z-40 w-[min(82vw,280px)] bg-canvas shadow-2xl transition-transform duration-200 ease-out",
                    isMobile
                      ? "inset-y-0 pb-[env(safe-area-inset-bottom)]"
                      : "inset-y-9",
                  )
                : "transition-[width] duration-200 ease-out",
              overlaySidebar && !sidebarOpen && "pointer-events-none -translate-x-full",
              !overlaySidebar && (sidebarOpen ? "w-[248px]" : "w-0"),
            )}
          >
            <Sidebar
              page={page}
              onSearch={() => setSearchOpen(true)}
              name={name}
              searchShortcut={searchShortcut}
              onNavigate={() => {
                if (overlaySidebar) setSidebarOpen(false);
              }}
            />
          </div>
          {sidebarOpen && !overlaySidebar ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Close sidebar"
              title="Close sidebar"
              className="group absolute left-[248px] top-1/2 z-20 flex h-24 w-4 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center"
            >
              <span className="flex h-10 w-4 items-center justify-center rounded-full border border-line bg-surface text-faint opacity-0 shadow-sm transition group-hover:opacity-100 group-focus-visible:opacity-100">
                <ChevronLeft className="h-3 w-3" />
              </span>
            </button>
          ) : null}
          <main
            ref={mainScrollRef}
            className="mobile-scroll-area min-w-0 flex-1 overflow-y-auto overflow-x-hidden"
            style={{ paddingBottom: isMobile ? "env(safe-area-inset-bottom)" : undefined }}
          >
            <Suspense
              fallback={
                <div className="mx-auto w-full max-w-[900px] px-4 py-8 sm:px-6">
                  <Spinner />
                </div>
              }
            >
              <Page page={page} name={name} onNameChange={saveName} />
            </Suspense>
          </main>
        </div>
      </div>
      <SearchPalette open={searchOpen} onClose={closeSearch} />
      <MobileScrollRail scrollRef={mainScrollRef} />
      <NamePrompt open={!name} onSave={saveName} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ToastProvider>
            <Shell />
          </ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
