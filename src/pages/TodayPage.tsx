import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Repeat } from "lucide-react";
import {
  getToday,
  listScopes,
  type Task,
} from "@/lib/api";
import { navigate } from "@/lib/router";
import { useToast } from "@/lib/toast";
import { Button, Spinner } from "@/components/ui";
import {
  DeleteTaskDialog,
  TaskComposer,
  TaskEditDialog,
  TaskEmptyState,
  TaskSection,
  useTaskMutations,
} from "@/components/TaskViews";
import { DayIdeas } from "@/components/DayIdeas";
import { RotatingTip } from "@/components/RotatingTip";
import { formatLongDate } from "@/lib/utils";
import { fromISODate, todayISO } from "@/lib/dates";
import { greetingFor, thoughtFor } from "@/lib/quotes";

export function TodayPage({ name }: { name: string }) {
  const { pushToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [thoughtOffset, setThoughtOffset] = useState(() => {
    const [savedDate, savedOffset] = (
      localStorage.getItem("growlog-thought") ?? ""
    ).split(":");
    return savedDate === todayISO() ? Number(savedOffset) || 0 : 0;
  });

  const todayQuery = useQuery({ queryKey: ["today"], queryFn: getToday });
  const scopesQuery = useQuery({ queryKey: ["scopes"], queryFn: listScopes });
  const { toggle, add, reorder } = useTaskMutations();

  const payload = todayQuery.data;
  const todayDate = payload?.date ?? todayISO();
  const date = fromISODate(todayDate);
  const thought = thoughtFor(todayDate, thoughtOffset);
  const pendingToday = payload?.tasks.filter((task) => !task.completedAt) ?? [];
  const completedToday = useMemo(() => {
    const scheduled = payload?.tasks.filter((task) => task.completedAt) ?? [];
    const carried = payload?.completedToday ?? [];
    const seen = new Set<string>();
    return [...scheduled, ...carried].filter((task) => {
      if (seen.has(task.id)) return false;
      seen.add(task.id);
      return true;
    });
  }, [payload]);
  const carried = payload?.carried ?? [];
  const stats = payload?.stats ?? { total: 0, completed: 0, pending: 0, carried: 0 };
  const busyId = toggle.isPending ? toggle.variables?.id ?? null : null;

  const focusComposer = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        focusComposer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusComposer]);

  const addTask = async (
    title: string,
    scopeId: string | null,
    priority: number,
  ) => {
    try {
      await add.mutateAsync({
        title,
        scopeId,
        priority,
        date: payload?.date ?? new Date().toISOString().slice(0, 10),
      });
      pushToast("Task added.", "success");
      return true;
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), "error");
      return false;
    }
  };

  const toggleTask = (task: Task) => {
    toggle.mutate(task, {
      onSuccess: () => {
        pushToast(
          task.completedAt ? "Task marked incomplete." : "Task completed.",
          "success",
        );
      },
    });
  };

  const rerollThought = () => {
    setThoughtOffset((current) => {
      const next = current + 1;
      localStorage.setItem("growlog-thought", `${todayISO()}:${next}`);
      return next;
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {greetingFor(new Date(), name)}
          </h1>
          <p className="mt-1 text-sm text-muted">{formatLongDate(date)}</p>
        </div>
        <Button variant="secondary" onClick={() => navigate("recurring")}>
          <Repeat className="h-4 w-4" />
          Repeat
        </Button>
      </header>

      <section
        className="relative overflow-hidden rounded-2xl border border-accent/20 px-6 py-5"
        style={{
          background:
            "linear-gradient(135deg, color-mix(in srgb, var(--growlog-accent) 11%, var(--growlog-surface)) 0%, var(--growlog-surface) 62%)",
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-1 -top-10 font-serif text-[150px] leading-none text-accent/10"
        >
          “
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={rerollThought}
          aria-label="Show another thought"
          title="Show another thought"
          className="absolute right-2 top-2 z-10"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
        <div className="relative max-w-3xl">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent-strong/80">
            Thought of the day
          </p>
          <p className="mt-2 font-serif text-[17px] italic leading-7 text-ink">
            “{thought}”
          </p>
        </div>
      </section>

      <RotatingTip />

      <TaskComposer
        scopes={scopesQuery.data ?? []}
        onAdd={addTask}
        inputRef={inputRef}
      />

      {todayQuery.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading today…" />
        </div>
      ) : todayQuery.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {todayQuery.error instanceof Error
            ? todayQuery.error.message
            : String(todayQuery.error)}
        </div>
      ) : (
        <>
          {pendingToday.length === 0 &&
          carried.length === 0 &&
          completedToday.length === 0 ? (
            <TaskEmptyState onFocus={focusComposer} />
          ) : null}

          <TaskSection
            title="Today"
            subtitle="Tasks planned for this date."
            progress={{ completed: stats.completed, total: stats.total }}
            tasks={pendingToday}
            onToggle={toggleTask}
            onEdit={setEditing}
            onDelete={setDeleting}
            busyId={busyId}
            onReorder={(ids) => reorder.mutate(ids)}
          />

          <TaskSection
            title="Past Due"
            subtitle="Preserve the original date; complete them whenever you can."
            tasks={carried}
            empty={
              pendingToday.length === 0
                ? "No overdue work. The day starts clean."
                : undefined
            }
            onToggle={toggleTask}
            onEdit={setEditing}
            onDelete={setDeleting}
            busyId={busyId}
            onReorder={(ids) => reorder.mutate(ids)}
          />

          {completedToday.length > 0 ? (
            <TaskSection
              title="Completed today"
              subtitle="Including carried tasks completed today."
              tasks={completedToday}
              onToggle={toggleTask}
              onEdit={setEditing}
              onDelete={setDeleting}
              completedLabel
              busyId={busyId}
            />
          ) : null}
        </>
      )}

      <DayIdeas date={todayDate} title="Today's Notes" mode="touched" />

      <TaskEditDialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        task={editing}
        scopes={scopesQuery.data ?? []}
        onRequestDelete={(task) => {
          setEditing(null);
          setDeleting(task);
        }}
      />
      <DeleteTaskDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        task={deleting}
      />

    </div>
  );
}
