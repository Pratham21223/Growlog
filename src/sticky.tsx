import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@/styles/globals.css";
import { StrictMode, useEffect, useRef, useState, type DragEvent } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { Check, Pin, Trash2, X } from "lucide-react";
import {
  deleteTask,
  getStickyPinned,
  getToday,
  hideStickyWindow,
  reorderTasks,
  setStickyPinned,
  setTaskCompleted,
  showMainWindow,
  type Task,
} from "@/lib/api";
import { ThemeProvider } from "@/lib/theme";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { initFontScale } from "@/lib/appearance";
import { fromISODate, todayISO } from "@/lib/dates";
import { isCurrentWindow, listenForTaskChanges, notifyTasksChanged } from "@/lib/sync";
import { cn } from "@/lib/utils";

initFontScale();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 5_000, refetchOnWindowFocus: true },
  },
});

function StickyNote() {
  const client = useQueryClient();
  const didDragRef = useRef(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const pinNoticeTimer = useRef<number | undefined>(undefined);

  const flashPinNotice = (value: boolean) => {
    setPinNotice(value ? "Always on top" : "Always on top off");
    window.clearTimeout(pinNoticeTimer.current);
    pinNoticeTimer.current = window.setTimeout(() => setPinNotice(null), 1800);
  };

  useEffect(() => {
    void getStickyPinned()
      .then(setPinned)
      .catch(() => undefined);
    return () => window.clearTimeout(pinNoticeTimer.current);
  }, []);

  useEffect(() => {
    const unlisten = listen<boolean>("growlog:sticky-pinned", (event) => {
      setPinned(event.payload);
      flashPinNotice(event.payload);
    });
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, []);

  const togglePinned = async () => {
    const next = !pinned;
    setPinned(next);
    try {
      await setStickyPinned(next);
      flashPinNotice(next);
    } catch (cause) {
      setPinned(!next);
      setError(String(cause));
    }
  };

  const todayQuery = useQuery({ queryKey: ["today"], queryFn: getToday });
  const payload = todayQuery.data;
  const pending = payload?.tasks.filter((task) => !task.completedAt) ?? [];
  const date = payload?.date ?? todayISO();
  // Completed tasks are grouped by the day they were scheduled/created. A task
  // finished just after midnight stays on its own day instead of appearing in
  // today's sticky note.
  const completedTasks =
    payload?.tasks.filter(
      (task) => Boolean(task.completedAt) && task.scheduledDate === date,
    ) ?? [];

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["today"] });
    void client.invalidateQueries({ queryKey: ["tasks"] });
    void client.invalidateQueries({ queryKey: ["calendar"] });
    void client.invalidateQueries({ queryKey: ["activity"] });
    notifyTasksChanged();
  };

  useEffect(() => {
    const listener = listenForTaskChanges((source) => {
      if (isCurrentWindow(source)) return;
      void client.invalidateQueries({ queryKey: ["today"] });
    });
    return () => {
      void listener.then((dispose) => dispose());
    };
  }, [client]);

  const toggle = useMutation({
    mutationFn: (task: Task) => setTaskCompleted(task.id, !task.completedAt),
    onSuccess: invalidate,
    onError: (cause) => setError(String(cause)),
  });

  const remove = useMutation({
    mutationFn: (task: Task) => deleteTask(task.id),
    onSuccess: invalidate,
    onError: (cause) => setError(String(cause)),
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => reorderTasks(ids),
    onSuccess: invalidate,
    onError: (cause) => setError(String(cause)),
  });

  const drop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const from = pending.findIndex((task) => task.id === dragId);
    const to = pending.findIndex((task) => task.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...pending];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    reorder.mutate(next.map((task) => task.id));
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-line/70 bg-surface/95 text-ink backdrop-blur">
      <header
        data-tauri-drag-region
        onDoubleClick={() => void showMainWindow().catch(() => undefined)}
        className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3"
      >
        <div className="flex min-w-0 items-center gap-2" data-tauri-drag-region>
          <img src="/growlog-icon.png" alt="" className="h-5 w-5 rounded-md" />
          <div className="min-w-0">
            <div className="truncate text-[12px] font-semibold leading-4">
              Today
            </div>
            <div className="truncate text-[10px] leading-3 text-faint">
              {new Intl.DateTimeFormat(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              }).format(fromISODate(date))}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => void togglePinned()}
            aria-pressed={pinned}
            aria-label={pinned ? "Unpin from top" : "Pin on top"}
            title={pinned ? "Unpin from top" : "Pin on top"}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg transition",
              pinned
                ? "bg-accent-soft text-accent-strong"
                : "text-faint hover:bg-surface-2 hover:text-ink",
            )}
          >
            <Pin className={cn("h-3.5 w-3.5", pinned && "fill-current")} />
          </button>
          <button
            type="button"
            onClick={() => void hideStickyWindow().catch(() => undefined)}
            aria-label="Close sticky note"
            title="Close sticky note"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-danger/15 hover:text-danger"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>
      {pinNotice ? (
        <div className="pointer-events-none absolute right-2 top-14 z-10 rounded-full border border-line bg-surface-2/95 px-2.5 py-1 text-[10px] font-medium text-muted shadow-sm">
          {pinNotice}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {todayQuery.isLoading ? (
          <p className="px-2 py-4 text-[11px] text-faint">Loading today…</p>
        ) : todayQuery.error ? (
          <p className="px-2 py-4 text-[11px] text-danger">
            {String(todayQuery.error)}
          </p>
        ) : (
          <>
            {pending.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
                  <Check className="h-4 w-4" />
                </span>
                <p className="text-[13px] font-medium text-ink">All clear</p>
                <p className="text-[11px] leading-4 text-faint">
                  Nothing left for today.
                </p>
              </div>
            ) : null}
            {pending.map((task) => (
            <div
              key={task.id}
              draggable
              onClick={() => {
                if (didDragRef.current || toggle.isPending) return;
                toggle.mutate(task);
              }}
              onDragStart={(event: DragEvent<HTMLDivElement>) => {
                didDragRef.current = true;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", task.id);
                setDragId(task.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
                window.setTimeout(() => {
                  didDragRef.current = false;
                }, 0);
              }}
              onDragOver={(event: DragEvent<HTMLDivElement>) => {
                if (!dragId || dragId === task.id) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOverId(task.id);
              }}
              onDrop={(event: DragEvent<HTMLDivElement>) => {
                event.preventDefault();
                drop(task.id);
                setDragId(null);
                setOverId(null);
              }}
              className={cn(
                "group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2.5 transition",
                dragId === task.id && "opacity-45",
                overId === task.id &&
                  dragId !== task.id &&
                  "bg-accent-soft/40 ring-1 ring-accent/30",
                dragId !== task.id && "hover:bg-surface-2/70",
              )}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={false}
                aria-label={`Complete ${task.title}`}
                disabled={toggle.isPending}
                className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border border-line-strong bg-canvas text-transparent transition hover:border-accent/60 hover:text-accent"
              >
                <Check className="h-2.5 w-2.5" strokeWidth={3} />
              </button>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-ink">
                {task.title}
              </span>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  remove.mutate(task);
                }}
                aria-label={`Delete ${task.title}`}
                title="Delete task"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint opacity-0 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
            ))}

            {completedTasks.length > 0 ? (
              <div className="mt-1 border-t border-line/60 pt-1">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                  Completed · {completedTasks.length}
                </div>
                {completedTasks.map((task) => (
                  <div
                    key={task.id}
                    onClick={() => {
                      if (!toggle.isPending) toggle.mutate(task);
                    }}
                    className="group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2.5 transition hover:bg-surface-2/50"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked
                      aria-label={`Mark ${task.title} incomplete`}
                      disabled={toggle.isPending}
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border border-transparent bg-button text-button-ink"
                    >
                      <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </button>
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-muted line-through decoration-line-strong">
                      {task.title}
                    </span>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        remove.mutate(task);
                      }}
                      aria-label={`Delete ${task.title}`}
                      title="Delete task"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint opacity-0 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      {error ? (
        <p className="border-t border-danger/20 bg-danger/5 px-3 py-2 text-[11px] text-danger">
          {error}
        </p>
      ) : null}

    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <StickyNote />
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
