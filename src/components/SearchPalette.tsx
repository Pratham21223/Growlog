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
  CheckCircle2,
  Circle,
  CornerDownLeft,
  FileText,
  Search,
} from "lucide-react";
import {
  listNotes,
  searchTasks,
  type NoteSummary,
  type Task,
} from "@/lib/api";
import { navigate } from "@/lib/router";
import { formatFullDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { SearchSnippet } from "@/components/SearchSnippet";

type Result =
  | { kind: "task"; task: Task }
  | { kind: "note"; note: NoteSummary };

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
    const timer = window.setTimeout(() => setDebounced(query.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  const active = open && debounced.length >= 2;
  const tasksQuery = useQuery({
    queryKey: ["search", "tasks", debounced],
    queryFn: () => searchTasks(debounced, 8),
    enabled: active,
    staleTime: 10_000,
  });
  const notesQuery = useQuery({
    queryKey: ["search", "notes", debounced],
    queryFn: () =>
      listNotes({ search: debounced, includeArchived: false }),
    enabled: active,
    staleTime: 10_000,
  });

  const tasks = tasksQuery.data ?? [];
  const notes = (notesQuery.data ?? []).slice(0, 8);
  const results = useMemo<Result[]>(
    () => [
      ...tasks.map((task) => ({ kind: "task" as const, task })),
      ...notes.map((note) => ({ kind: "note" as const, note })),
    ],
    [notes, tasks],
  );

  useEffect(() => {
    setSelected(0);
  }, [debounced, notes.length, tasks.length]);

  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`search-result-${selected}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, selected]);

  if (!open) return null;

  const openResult = (result: Result | undefined) => {
    if (!result) return;
    if (result.kind === "task") {
      navigate("calendar", {
        date: result.task.scheduledDate,
        view: "day",
      });
    } else {
      navigate("vault", {
        note: result.note.id,
        ...(debounced ? { find: debounced } : {}),
      });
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

  const loading = tasksQuery.isFetching || notesQuery.isFetching;
  const error = tasksQuery.error ?? notesQuery.error;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center bg-black/45 px-4 pt-[10vh] backdrop-blur-[2px]"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-[640px] overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_30px_90px_-20px_rgba(0,0,0,0.7)]"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search tasks and notes"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search tasks and notes…"
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
          />
          {loading ? (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
          ) : (
            <kbd className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-faint">
              Esc
            </kbd>
          )}
        </div>

        <div className="max-h-[min(440px,60vh)] overflow-y-auto p-1.5">
          {!active ? (
            <div className="px-3 py-10 text-center text-xs text-faint">
              Type at least two characters to search your tasks and notes.
            </div>
          ) : error ? (
            <div className="px-3 py-8 text-center text-xs text-danger">
              {error instanceof Error ? error.message : String(error)}
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="px-3 py-10 text-center text-xs text-faint">
              No matches for “{debounced}”.
            </div>
          ) : (
            <>
              {tasks.length > 0 ? (
                <div className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  Tasks
                </div>
              ) : null}
              {tasks.map((task, index) => {
                const isSelected = selected === index;
                return (
                  <button
                    key={task.id}
                    id={`search-result-${index}`}
                    type="button"
                    onClick={() => openResult({ kind: "task", task })}
                    onMouseEnter={() => setSelected(index)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition",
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
                          "truncate text-xs font-medium",
                          task.completedAt ? "text-muted line-through" : "text-ink",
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
                        {task.carried ? (
                          <>
                            <span>·</span>
                            <span className="text-warning">carried</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}

              {notes.length > 0 ? (
                <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                  Notes
                </div>
              ) : null}
              {notes.map((note, index) => {
                const flatIndex = tasks.length + index;
                const isSelected = selected === flatIndex;
                return (
                  <button
                    key={note.id}
                    id={`search-result-${flatIndex}`}
                    type="button"
                    onClick={() => openResult({ kind: "note", note })}
                    onMouseEnter={() => setSelected(flatIndex)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition",
                      isSelected ? "bg-accent-soft" : "hover:bg-surface-2/60",
                    )}
                  >
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-faint" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-ink">
                        {note.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
                        <ScopeLabel
                          name={note.scopeName}
                          color={note.scopeColor}
                        />
                        <span>·</span>
                        <span>updated {noteDate(note.updatedAt)}</span>
                      </div>
                      {note.snippet ? (
                        <div className="mt-1 line-clamp-2 text-[10.5px] leading-4 text-muted">
                          <SearchSnippet text={note.snippet} />
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[10px] text-faint">
          <span className="flex items-center gap-2">
            <span>↑ ↓ navigate</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" /> open
            </span>
          </span>
          <span>Esc close</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
