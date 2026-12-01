import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Calculator,
  CalendarDays,
  CheckCircle2,
  Circle,
  CornerDownLeft,
  FileText,
  Grid3X3,
  Leaf,
  NotebookPen,
  Repeat,
  Search,
  Settings as SettingsIcon,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  listNotes,
  openSystemApp,
  searchSystemApps,
  searchTasks,
  type NoteSummary,
  type SystemApp,
  type Task,
} from "@/lib/api";
import { navigate, type PageKey } from "@/lib/router";
import { formatFullDate } from "@/lib/dates";
import { evaluateExpression, formatCalculation } from "@/lib/calculator";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { SearchSnippet } from "@/components/SearchSnippet";
import { AppIcon } from "@/components/AppIcon";

type Result =
  | { kind: "app"; app: SystemApp }
  | { kind: "task"; task: Task }
  | { kind: "note"; note: NoteSummary }
  | { kind: "calc"; expression: string; value: string }
  | {
      kind: "page";
      page: PageKey;
      label: string;
      description: string;
      icon: LucideIcon;
    };

const PAGES: {
  key: PageKey;
  label: string;
  description: string;
  icon: LucideIcon;
}[] = [
  { key: "today", label: "Today", description: "Tasks and notes for today", icon: Leaf },
  { key: "calendar", label: "Calendar", description: "Day, week, and month", icon: CalendarDays },
  { key: "activity", label: "Activity", description: "Streaks and completed work", icon: Grid3X3 },
  { key: "vault", label: "Vault", description: "Markdown notes", icon: NotebookPen },
  { key: "scopes", label: "Scopes", description: "Folders for your work", icon: Boxes },
  { key: "recurring", label: "Recurring", description: "Repeating tasks", icon: Repeat },
  { key: "settings", label: "Settings", description: "Preferences and backups", icon: SettingsIcon },
];

function matchScore(text: string, needle: string) {
  const value = text.toLowerCase();
  if (value === needle) return 1_000;
  if (value.startsWith(needle)) return 700;
  if (value.split(/\s+/).some((word) => word.startsWith(needle))) return 500;
  if (value.includes(needle)) return 300;
  return 0;
}

function noteDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function ScopeLabel({
  name,
  color,
}: {
  name: string | null;
  color: string | null;
}) {
  if (!name) return <span className="text-faint">Default</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: color ?? "#2e7d4f" }}
      />
      {name}
    </span>
  );
}

export function SearchPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState(0);
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setDebounced("");
    setSelected(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose, open]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 70);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searchEnabled = open && debounced.length > 0;
  const tasksQuery = useQuery({
    queryKey: ["search", "tasks", debounced],
    queryFn: () => searchTasks(debounced, 8),
    enabled: searchEnabled,
    staleTime: 10_000,
  });
  const notesQuery = useQuery({
    queryKey: ["search", "notes", debounced],
    queryFn: () =>
      listNotes({ search: debounced, includeArchived: false }),
    enabled: searchEnabled,
    staleTime: 10_000,
  });
  const appsQuery = useQuery({
    queryKey: ["search", "apps", debounced],
    queryFn: () => searchSystemApps(debounced, 6),
    enabled: searchEnabled,
    staleTime: 60_000,
  });

  const tasks = tasksQuery.data ?? [];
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
    return ranked.slice(0, 8);
  }, [needle, notesQuery.data]);
  const apps = appsQuery.data ?? [];
  const pageMatches = useMemo(() => {
    const needle = debounced.toLowerCase();
    if (!needle) return [];
    return PAGES.filter(
      (page) =>
        page.label.toLowerCase().includes(needle) ||
        page.description.toLowerCase().includes(needle),
    );
  }, [debounced]);

  const calculation = useMemo(() => {
    const value = evaluateExpression(query);
    if (value === null) return null;
    return {
      kind: "calc" as const,
      expression: query.trim(),
      value: formatCalculation(value),
    };
  }, [query]);

  const results = useMemo<Result[]>(
    () => [
      ...(calculation ? [calculation] : []),
      ...notes.map((note) => ({ kind: "note" as const, note })),
      ...tasks.map((task) => ({ kind: "task" as const, task })),
      ...apps.map((app) => ({ kind: "app" as const, app })),
      ...pageMatches.map((page) => ({
        kind: "page" as const,
        page: page.key,
        label: page.label,
        description: page.description,
        icon: page.icon,
      })),
    ],
    [apps, calculation, notes, pageMatches, tasks],
  );

  useEffect(() => {
    setSelected(0);
  }, [
    apps.length,
    calculation?.value,
    debounced,
    notes.length,
    pageMatches.length,
    tasks.length,
  ]);

  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`search-result-${selected}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, selected]);

  if (!open) return null;

  const openResult = (result: Result | undefined) => {
    if (!result) return;
    if (result.kind === "app") {
      onClose();
      void openSystemApp(result.app.desktopPath).catch((error: unknown) => {
        pushToast(
          error instanceof Error ? error.message : "The app could not open.",
          "info",
        );
      });
      return;
    }
    if (result.kind === "calc") {
      const copy = navigator.clipboard?.writeText(result.value);
      if (copy) {
        void copy
          .then(() => pushToast(`Copied ${result.value}.`, "success"))
          .catch(() => pushToast(`= ${result.value}`, "info"));
      } else {
        pushToast(`= ${result.value}`, "info");
      }
      onClose();
      return;
    }
    if (result.kind === "task") {
      navigate("calendar", {
        date: result.task.scheduledDate,
        view: "day",
      });
    } else if (result.kind === "note") {
      navigate("vault", {
        note: result.note.id,
        ...(debounced ? { find: debounced } : {}),
      });
    } else {
      navigate(result.page);
    }
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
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
    searchEnabled &&
    (tasksQuery.isFetching || notesQuery.isFetching || appsQuery.isFetching);
  const error = tasksQuery.error ?? notesQuery.error ?? appsQuery.error;
  const calcOffset = 0;
  const notesOffset = calcOffset + (calculation ? 1 : 0);
  const tasksOffset = notesOffset + notes.length;
  const appsOffset = tasksOffset + tasks.length;
  const pagesOffset = appsOffset + apps.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/35 px-4 py-6 backdrop-blur-md max-md:items-start max-md:bg-black/50 max-md:px-3 max-md:pb-4 max-md:pt-[9vh] max-md:backdrop-blur-sm"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        className="animate-rise w-full max-w-[720px] overflow-hidden rounded-[24px] border border-line/80 bg-surface/95 backdrop-blur-sm max-md:rounded-2xl max-md:backdrop-blur-none"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search Growlog"
      >
        <div
          className={cn(
            "flex items-center gap-3 px-5 py-4 max-md:px-4 max-md:py-3",
            debounced && "border-b border-line/70",
          )}
        >
          <Search className="h-5 w-5 shrink-0 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search Anything"
            className="min-w-0 flex-1 border-0 bg-transparent text-base text-ink outline-none placeholder:text-faint"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setDebounced("");
                setSelected(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              title="Clear"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint transition hover:bg-surface-2 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {loading ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
          ) : (
            <kbd className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-faint">
              Esc
            </kbd>
          )}
        </div>

        {debounced ? (
          <>
            <div className="max-h-[min(500px,62vh)] overflow-y-auto overscroll-contain p-2 max-md:max-h-[min(500px,62dvh)]">
              {error ? (
            <div className="px-3 py-8 text-center text-xs text-danger">
              {error instanceof Error ? error.message : String(error)}
            </div>
          ) : results.length === 0 && !loading ? (
            debounced ? (
              <div className="px-3 py-10 text-center">
                <p className="text-[13px] font-medium text-ink">No results</p>
                <p className="mt-1 text-[11px] text-faint">
                  Nothing matches “{debounced}”.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center px-6 pb-9 pt-6 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-2/70 text-faint">
                  <Search className="h-[19px] w-[19px]" strokeWidth={1.7} />
                </span>
                <p className="mt-3 text-[14px] font-medium text-ink">
                  Search Anything
                </p>
                <p className="mt-1 text-[11px] text-faint">
                  Start typing to search.
                </p>
              </div>
            )
          ) : (
            <>
              {calculation ? (
                <button
                  id={`search-result-${calcOffset}`}
                  type="button"
                  onClick={() => openResult(calculation)}
                  onMouseEnter={() => setSelected(calcOffset)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition",
                    selected === calcOffset
                      ? "bg-accent-soft"
                      : "hover:bg-surface-2/60",
                  )}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
                    <Calculator className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] text-faint">
                      {calculation.expression}
                    </div>
                    <div className="truncate text-lg font-semibold tracking-tight text-ink">
                      = {calculation.value}
                    </div>
                  </div>
                  <span className="shrink-0 text-[10px] font-medium text-faint">
                    Copy
                  </span>
                </button>
              ) : null}

              {notes.length > 0 ? (
                <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  Notes
                </div>
              ) : null}
              {notes.map((note, index) => {
                const isSelected = selected === notesOffset + index;
                return (
                  <button
                    key={note.id}
                    id={`search-result-${notesOffset + index}`}
                    type="button"
                    onClick={() => openResult({ kind: "note", note })}
                    onMouseEnter={() => setSelected(notesOffset + index)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition",
                      isSelected ? "bg-accent-soft" : "hover:bg-surface-2/60",
                    )}
                  >
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-faint" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">
                        {note.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
                        <ScopeLabel name={note.scopeName} color={note.scopeColor} />
                        <span>·</span>
                        <span>updated {noteDate(note.updatedAt)}</span>
                      </div>
                      {note.snippet ? (
                        <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted">
                          <SearchSnippet text={note.snippet} />
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}

              {tasks.length > 0 ? (
                <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  Tasks
                </div>
              ) : null}
              {tasks.map((task, index) => {
                const flatIndex = tasksOffset + index;
                const isSelected = selected === flatIndex;
                return (
                  <button
                    key={task.id}
                    id={`search-result-${flatIndex}`}
                    type="button"
                    onClick={() => openResult({ kind: "task", task })}
                    onMouseEnter={() => setSelected(flatIndex)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition",
                      isSelected ? "bg-accent-soft" : "hover:bg-surface-2/60",
                    )}
                  >
                    {task.completedAt ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    ) : (
                      <Circle className="mt-0.5 h-4 w-4 shrink-0 text-faint" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          "truncate text-[13px] font-medium",
                          task.completedAt
                            ? "text-muted line-through"
                            : "text-ink",
                        )}
                      >
                        {task.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
                        <span>{formatFullDate(task.scheduledDate)}</span>
                        <span>·</span>
                        <ScopeLabel
                          name={task.scopeName}
                          color={task.scopeColor}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}

              {apps.length > 0 ? (
                <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  Applications
                </div>
              ) : null}
              {apps.map((app, index) => {
                const isSelected = selected === appsOffset + index;
                return (
                  <button
                    key={app.id}
                    id={`search-result-${appsOffset + index}`}
                    type="button"
                    onClick={() => openResult({ kind: "app", app })}
                    onMouseEnter={() => setSelected(appsOffset + index)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition",
                      isSelected ? "bg-accent-soft" : "hover:bg-surface-2/60",
                    )}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-2/70 p-1.5 text-muted">
                      <AppIcon app={app} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">
                        {app.name}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-faint">
                        {app.description || "Application"}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 text-[10px] font-medium transition-opacity",
                        isSelected ? "text-accent-strong" : "text-faint opacity-0",
                      )}
                    >
                      Open
                    </span>
                  </button>
                );
              })}

              {pageMatches.length > 0 ? (
                <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  {debounced ? "Pages" : "Go to"}
                </div>
              ) : null}
              {pageMatches.map((page, index) => {
                const flatIndex = pagesOffset + index;
                const isSelected = selected === flatIndex;
                const Icon = page.icon;
                return (
                  <button
                    key={page.key}
                    id={`search-result-${flatIndex}`}
                    type="button"
                    onClick={() =>
                      openResult({
                        kind: "page",
                        page: page.key,
                        label: page.label,
                        description: page.description,
                        icon: page.icon,
                      })
                    }
                    onMouseEnter={() => setSelected(flatIndex)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition",
                      isSelected ? "bg-accent-soft" : "hover:bg-surface-2/60",
                    )}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">
                        {page.label}
                      </div>
                      <div className="truncate text-[10px] text-faint">
                        {page.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>

            <div className="flex items-center justify-between border-t border-line/70 px-4 py-2 text-[10px] text-faint">
              <span className="flex items-center gap-2">
                <span>↑ ↓ navigate</span>
                <span className="inline-flex items-center gap-1">
                  <CornerDownLeft className="h-3 w-3" />
                  open
                </span>
              </span>
              <span>Search, calculate, or jump</span>
            </div>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
