import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@/styles/globals.css";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  Calculator,
  CalendarDays,
  FileText,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  hideSpotlightWindow,
  listNotes,
  openMainRoute,
  openSystemApp,
  searchSystemApps,
  searchTasks,
  type NoteSummary,
  type SystemApp,
  type Task,
} from "@/lib/api";
import { evaluateExpression, formatCalculation } from "@/lib/calculator";
import { formatFullDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { ThemeProvider } from "@/lib/theme";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { initFontScale } from "@/lib/appearance";
import { SearchSnippet } from "@/components/SearchSnippet";
import { AppIcon } from "@/components/AppIcon";

initFontScale();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 5_000, refetchOnWindowFocus: false },
  },
});

type Result =
  | { kind: "calc"; expression: string; value: string }
  | { kind: "note"; note: NoteSummary }
  | { kind: "task"; task: Task }
  | { kind: "app"; app: SystemApp };

function matchScore(text: string, needle: string) {
  const value = text.toLowerCase();
  if (value === needle) return 1_000;
  if (value.startsWith(needle)) return 700;
  if (value.split(/\s+/).some((word) => word.startsWith(needle))) return 500;
  if (value.includes(needle)) return 300;
  return 0;
}

function RowIcon({
  icon: Icon,
  tone = "default",
}: {
  icon: LucideIcon;
  tone?: "default" | "accent";
}) {
  return (
    <span
      className={cn(
        "flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]",
        tone === "accent"
          ? "bg-accent-soft text-accent-strong"
          : "bg-surface-2/80 text-muted",
      )}
    >
      <Icon className="h-[17px] w-[17px]" strokeWidth={1.8} />
    </span>
  );
}

function ResultRow({
  result,
  selected,
  onSelect,
  onHover,
}: {
  result: Result;
  selected: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  let title = "";
  let detail = "";
  let snippet: string | null = null;
  let action = "Open";
  let icon: React.ReactNode = <RowIcon icon={FileText} />;

  if (result.kind === "calc") {
    icon = <RowIcon icon={Calculator} tone="accent" />;
    title = `= ${result.value}`;
    detail = result.expression;
    action = "Copy";
  } else if (result.kind === "note") {
    title = result.note.title;
    detail = result.note.scopeName ?? "Default";
    snippet = result.note.snippet ?? null;
  } else if (result.kind === "task") {
    icon = <RowIcon icon={CalendarDays} />;
    title = result.task.title;
    detail = formatFullDate(result.task.scheduledDate);
  } else {
    icon = (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[11px] bg-surface-2/70 p-1.5 text-muted">
        <AppIcon app={result.app} />
      </span>
    );
    title = result.app.name;
    detail = result.app.description || "Application";
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={onHover}
      className={cn(
        "group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-100",
        selected ? "bg-accent-soft" : "hover:bg-surface-2/60",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium leading-5 text-ink">
          {title}
        </span>
        {snippet ? (
          <SearchSnippet
            text={snippet}
            className="mt-0.5 line-clamp-1 block text-[10.5px] leading-4 text-faint"
          />
        ) : (
          <span className="mt-0.5 block truncate text-[10.5px] leading-4 text-faint">
            {detail}
          </span>
        )}
      </span>
      <span
        className={cn(
          "shrink-0 text-[10px] font-medium transition-opacity",
          selected ? "text-accent-strong opacity-100" : "text-faint opacity-0",
        )}
      >
        {action}
      </span>
    </button>
  );
}

function Spotlight() {
  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | null>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState(0);
  const [closing, setClosing] = useState(false);
  const appWindow = getCurrentWindow();

  useEffect(() => {
  }, [appWindow]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 60);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searching = debounced.length > 0;
  const notesQuery = useQuery({
    queryKey: ["spotlight", "notes", debounced],
    queryFn: () => listNotes({ search: debounced, includeArchived: false }),
    enabled: searching,
  });
  const tasksQuery = useQuery({
    queryKey: ["spotlight", "tasks", debounced],
    queryFn: () => searchTasks(debounced, 8),
    enabled: searching,
  });
  const appsQuery = useQuery({
    queryKey: ["spotlight", "apps", debounced],
    queryFn: () => searchSystemApps(debounced, 8),
    enabled: searching,
    staleTime: 60_000,
  });

  const calculation = useMemo(() => {
    if (!query.trim()) return null;
    const value = evaluateExpression(query);
    if (value === null) return null;
    return {
      kind: "calc" as const,
      expression: query.trim(),
      value: formatCalculation(value),
    };
  }, [query]);

  const needle = debounced.toLowerCase();
  const notes = useMemo(() => {
    const ranked = [...(notesQuery.data ?? [])];
    ranked.sort((left, right) => {
      const titleDelta =
        matchScore(right.title, needle) - matchScore(left.title, needle);
      if (titleDelta !== 0) return titleDelta;
      const bodyDelta =
        matchScore(right.snippet ?? "", needle) -
        matchScore(left.snippet ?? "", needle);
      if (bodyDelta !== 0) return bodyDelta;
      return right.updatedAt.localeCompare(left.updatedAt);
    });
    return ranked.slice(0, 6);
  }, [needle, notesQuery.data]);
  const tasks = useMemo(() => {
    const ranked = [...(tasksQuery.data ?? [])];
    ranked.sort(
      (left, right) =>
        matchScore(right.title, needle) - matchScore(left.title, needle),
    );
    return ranked.slice(0, 6);
  }, [needle, tasksQuery.data]);
  const apps = (appsQuery.data ?? []).slice(0, 6);

  const results = useMemo<Result[]>(
    () => [
      ...(calculation ? [calculation] : []),
      ...notes.map((note) => ({ kind: "note" as const, note })),
      ...tasks.map((task) => ({ kind: "task" as const, task })),
      ...apps.map((app) => ({ kind: "app" as const, app })),
    ],
    [apps, calculation, notes, tasks],
  );

  const indexed = results.map((result, index) => ({ result, index }));
  const sections = [
    {
      label: "Calculations",
      items: indexed.filter(({ result }) => result.kind === "calc"),
    },
    {
      label: "Notes",
      items: indexed.filter(({ result }) => result.kind === "note"),
    },
    {
      label: "Tasks",
      items: indexed.filter(({ result }) => result.kind === "task"),
    },
    {
      label: "Applications",
      items: indexed.filter(({ result }) => result.kind === "app"),
    },
  ].filter((section) => section.items.length > 0);

  useEffect(() => {
    setSelected(0);
  }, [debounced, results.length]);

  const focusSearch = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setClosing(false);
    setQuery("");
    setDebounced("");
    setSelected(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  useEffect(() => {
    focusSearch();
    const unlisten = listen("spotlight:opened", focusSearch);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeWithAnimation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      void unlisten.then((dispose) => dispose());
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void getCurrentWindow()
      .onFocusChanged(({ payload }) => {
        if (!payload) closeWithAnimation();
      })
      .then((unlisten) => {
        dispose = unlisten;
      });
    return () => dispose?.();
  }, []);

  function closeWithAnimation() {
    if (closeTimer.current) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      void hideSpotlightWindow();
    }, 40);
  }

  const dismiss = () => {
    void hideSpotlightWindow();
  };

  const openResult = (result: Result | undefined) => {
    if (!result) return;
    if (result.kind === "calc") {
      void navigator.clipboard?.writeText(result.value);
      dismiss();
      return;
    }
    if (result.kind === "app") {
      dismiss();
      void openSystemApp(result.app.desktopPath);
      return;
    }
    if (result.kind === "note") {
      const find = debounced
        ? `&find=${encodeURIComponent(debounced)}`
        : "";
      dismiss();
      void openMainRoute(
        `#/vault?note=${encodeURIComponent(result.note.id)}${find}`,
      );
      return;
    }
    dismiss();
    void openMainRoute(
      `#/calendar?date=${encodeURIComponent(result.task.scheduledDate)}&view=day`,
    );
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (results.length === 0) return;
      setSelected((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      openResult(results[selected]);
    }
  };

  const loading =
    searching &&
    (notesQuery.isFetching || tasksQuery.isFetching || appsQuery.isFetching);
  const error = notesQuery.error ?? tasksQuery.error ?? appsQuery.error;

  return (
    <div className="flex h-full items-center justify-center p-4">
      <div
        className={cn(
          "spotlight-panel w-full max-w-[760px] overflow-hidden rounded-[24px] border border-line/70 bg-surface/95 backdrop-blur-sm",
          closing && "spotlight-closing",
        )}
      >
        <div className="flex items-center gap-3.5 px-5 py-4 sm:px-6">
          <Search
            className="h-[21px] w-[21px] shrink-0 text-faint"
            strokeWidth={1.8}
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search Anything"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 border-0 bg-transparent text-[19px] font-normal tracking-[-0.01em] text-ink outline-none placeholder:text-faint sm:text-[20px]"
          />
          {loading ? (
            <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-line border-t-accent" />
          ) : null}
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setDebounced("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint transition hover:bg-surface-2 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <kbd className="shrink-0 rounded-md border border-line/80 bg-canvas/60 px-1.5 py-0.5 font-mono text-[9.5px] text-faint">
            Esc
          </kbd>
        </div>

        {searching ? (
          <>
            <div className="h-px bg-line/60" />
            <div className="spotlight-results max-h-[min(430px,calc(100vh-230px))] overflow-y-auto px-2 pb-2 pt-1">
              {error ? (
                <div className="px-4 py-10 text-center text-xs text-danger">
                  {error instanceof Error ? error.message : String(error)}
                </div>
              ) : results.length === 0 && !loading ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-[13px] font-medium text-ink">
                    No results
                  </p>
                  <p className="mt-1 text-[11px] text-faint">
                    Try another search.
                  </p>
                </div>
              ) : (
                sections.map((section) => (
                  <div key={section.label}>
                    <div className="px-3 pb-1 pt-2.5 text-[9.5px] font-semibold uppercase tracking-[0.15em] text-faint">
                      {section.label}
                    </div>
                    {section.items.map(({ result, index }) => (
                      <ResultRow
                        key={`${result.kind}-${index}`}
                        result={result}
                        selected={selected === index}
                        onSelect={() => openResult(result)}
                        onHover={() => setSelected(index)}
                      />
                    ))}
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center justify-between border-t border-line/60 px-4 py-2 text-[9.5px] text-faint">
              <span>↑↓ navigate · ↵ open · esc close</span>
              <span className="font-medium tracking-wide">Growlog</span>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <Spotlight />
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
