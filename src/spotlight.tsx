import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@/styles/globals.css";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  AppWindow,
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

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-muted">
      <Icon className="h-4 w-4" />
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
  let icon: LucideIcon = FileText;
  let title = "";
  let detail = "";
  let trailing = "";
  let snippet: string | null = null;

  if (result.kind === "calc") {
    icon = Calculator;
    title = `= ${result.value}`;
    detail = result.expression;
    trailing = "Copy";
  } else if (result.kind === "note") {
    icon = FileText;
    title = result.note.title;
    detail = result.note.scopeName ?? "Default";
    snippet = result.note.snippet ?? null;
  } else if (result.kind === "task") {
    icon = CalendarDays;
    title = result.task.title;
    detail = formatFullDate(result.task.scheduledDate);
  } else {
    icon = AppWindow;
    title = result.app.name;
    detail = result.app.description || "Application";
    trailing = "Open";
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition",
        selected ? "bg-accent-soft" : "hover:bg-surface-2/70",
      )}
    >
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-faint">
          {detail}
        </span>
        {snippet ? (
          <SearchSnippet
            text={snippet}
            className="mt-1 block line-clamp-2 text-[10px] leading-4 text-muted"
          />
        ) : null}
      </span>
      {trailing ? (
        <span className="shrink-0 text-[10px] font-medium text-faint">
          {trailing}
        </span>
      ) : null}
    </button>
  );
}

function Spotlight() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 140);
    return () => window.clearTimeout(timer);
  }, [query]);

  const notesQuery = useQuery({
    queryKey: ["spotlight", "notes", debounced],
    queryFn: () =>
      listNotes({
        search: debounced || undefined,
        includeArchived: false,
      }),
  });
  const tasksQuery = useQuery({
    queryKey: ["spotlight", "tasks", debounced],
    queryFn: () => searchTasks(debounced, 6),
    enabled: debounced.length > 0,
  });
  const appsQuery = useQuery({
    queryKey: ["spotlight", "apps", debounced],
    queryFn: () => searchSystemApps(debounced, 8),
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

  const notes = (notesQuery.data ?? []).slice(0, debounced ? 6 : 5);
  const tasks = tasksQuery.data ?? [];
  const apps = (appsQuery.data ?? []).slice(0, debounced ? 6 : 5);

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
    { label: "Calculate", items: indexed.filter(({ result }) => result.kind === "calc") },
    { label: "Notes", items: indexed.filter(({ result }) => result.kind === "note") },
    { label: "Tasks", items: indexed.filter(({ result }) => result.kind === "task") },
    { label: "Applications", items: indexed.filter(({ result }) => result.kind === "app") },
  ].filter((section) => section.items.length > 0);

  useEffect(() => {
    setSelected(0);
  }, [debounced, results.length]);

  useEffect(() => {
    const focus = () => {
      setQuery("");
      setDebounced("");
      setSelected(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    };
    focus();
    const unlisten = listen("spotlight:opened", focus);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void hideSpotlightWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      void unlisten.then((dispose) => dispose());
    };
  }, []);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void getCurrentWindow()
      .onFocusChanged(({ payload }) => {
        if (!payload) void hideSpotlightWindow();
      })
      .then((unlisten) => {
        dispose = unlisten;
      });
    return () => dispose?.();
  }, []);

  const close = () => {
    void hideSpotlightWindow();
  };

  const openResult = (result: Result | undefined) => {
    if (!result) return;
    if (result.kind === "calc") {
      void navigator.clipboard?.writeText(result.value);
      close();
      return;
    }
    if (result.kind === "app") {
      close();
      void openSystemApp(result.app.desktopPath);
      return;
    }
    if (result.kind === "note") {
      const find = debounced
        ? `&find=${encodeURIComponent(debounced)}`
        : "";
      close();
      void openMainRoute(
        `#/vault?note=${encodeURIComponent(result.note.id)}${find}`,
      );
      return;
    }
    close();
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
    notesQuery.isFetching || tasksQuery.isFetching || appsQuery.isFetching;

  return (
    <div className="flex h-full justify-center px-4 pt-5">
      <div className="w-full max-w-[820px] overflow-hidden rounded-[26px] border border-line/80 bg-surface/95 shadow-[0_40px_120px_-24px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
        <div className="flex items-center gap-4 border-b border-line/70 px-6 py-4">
          <Search className="h-5 w-5 shrink-0 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search notes, tasks, apps, or calculate…"
            className="min-w-0 flex-1 border-0 bg-transparent text-2xl font-medium tracking-tight text-ink outline-none placeholder:text-faint"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-faint hover:bg-surface-2 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
          <kbd className="shrink-0 rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-faint">
            Esc
          </kbd>
        </div>

        <div className="max-h-[430px] overflow-y-auto p-2">
          {loading && results.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-faint">
              Searching…
            </div>
          ) : results.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-faint">
              {debounced
                ? `No results for “${debounced}”.`
                : "Search notes and tasks, launch apps, or type a calculation."}
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.label}>
                <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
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

        <div className="flex items-center justify-between border-t border-line/70 px-4 py-2 text-[10px] text-faint">
          <span>↑↓ navigate · Enter open · Esc close</span>
          <span>Growlog Search</span>
        </div>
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
