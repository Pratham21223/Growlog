import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDot,
} from "lucide-react";
import {
  getCalendarRange,
  listScopes,
  listTasksForDate,
  listTasksRange,
  type DaySummary,
  type Task,
} from "@/lib/api";
import { useHashRoute, navigate } from "@/lib/router";
import { useToast } from "@/lib/toast";
import {
  addDays,
  addMonths,
  formatFullDate,
  formatMonthYear,
  formatShortDate,
  fromISODate,
  isToday,
  isWeekend,
  monthGrid,
  startOfWeek,
  todayISO,
  weekDates,
} from "@/lib/dates";
import { Spinner } from "@/components/ui";
import { DayIdeas } from "@/components/DayIdeas";
import { DailyLearnings } from "@/components/DailyLearnings";
import {
  DeleteTaskDialog,
  TaskComposer,
  TaskEditDialog,
  TaskSection,
  useTaskMutations,
} from "@/components/TaskViews";
import { cn, formatLongDate } from "@/lib/utils";

type CalendarView = "day" | "week" | "month";

const VIEWS: { key: CalendarView; label: string }[] = [
  { key: "day", label: "Day" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
];

function viewFrom(value: string | null): CalendarView {
  return value === "week" || value === "month" ? value : "day";
}

function groupTasks(tasks: Task[]): Map<string, Task[]> {
  const grouped = new Map<string, Task[]>();
  for (const task of tasks) {
    const list = grouped.get(task.scheduledDate) ?? [];
    list.push(task);
    grouped.set(task.scheduledDate, list);
  }
  return grouped;
}

function DayCell({
  date,
  summary,
  inMonth,
  onOpen,
}: {
  date: string;
  summary: DaySummary | undefined;
  inMonth: boolean;
  onOpen: () => void;
}) {
  const total = summary?.total ?? 0;
  const completed = summary?.completed ?? 0;
  const complete = total > 0 && completed === total;
  const today = isToday(date);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${formatFullDate(date)}: ${completed} of ${total} tasks completed`}
      className={cn(
        "group flex min-h-[72px] flex-col items-start gap-1 border-t border-line p-2 text-left transition hover:bg-surface-2/60",
        !inMonth && "bg-surface-2/20 opacity-45",
        today && "bg-accent-soft/50",
      )}
    >
      <span
        className={cn(
          "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11px] font-medium",
          today ? "bg-button text-button-ink" : "text-muted group-hover:text-ink",
        )}
      >
        {fromISODate(date).getDate()}
      </span>
      {total > 0 ? (
        <>
          <span className="flex items-center gap-1 text-[10px] text-muted">
            {complete ? (
              <CircleCheck className="h-3 w-3 text-accent" />
            ) : (
              <CircleDot className="h-3 w-3 text-faint" />
            )}
            {completed}/{total}
          </span>
          <div className="mt-auto flex w-full gap-0.5">
            {Array.from({ length: Math.min(total, 5) }, (_, index) => (
              <span
                key={index}
                className={cn(
                  "h-1 flex-1 rounded-full",
                  index < completed ? "bg-accent" : "bg-line-strong",
                )}
              />
            ))}
          </div>
        </>
      ) : (
        <span className="text-[10px] text-transparent">—</span>
      )}
    </button>
  );
}

function PeriodStats({
  eyebrow,
  period,
  total,
  completed,
  detail,
}: {
  eyebrow: string;
  period: string;
  total: number;
  completed: number;
  detail?: string;
}) {
  const rate = total > 0 ? completed / total : 0;
  const percent = Math.round(rate * 100);

  return (
    <section className="rounded-xl border border-line bg-surface px-4 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
          {eyebrow}
        </span>
        <span className="text-[10px] text-faint">{period}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
        <span className="text-lg font-semibold text-ink">{completed}</span>
        <span className="text-[11px] text-muted">of {total} completed</span>
        <span className="ml-auto text-[10px] font-medium text-accent-strong">
          {percent}%
        </span>
      </div>
      {detail ? <div className="mt-1 text-[10px] text-faint">{detail}</div> : null}
      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </section>
  );
}

export function CalendarPage() {
  const { query } = useHashRoute();
  const selectedDate = query.get("date") ?? todayISO();
  const view = viewFrom(query.get("view"));
  const today = todayISO();
  const { pushToast } = useToast();
  const [editing, setEditing] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const composerRef = useRef<HTMLInputElement>(null);

  const scopesQuery = useQuery({
    queryKey: ["scopes"],
    queryFn: () => listScopes(),
  });
  const { toggle, add, reorder } = useTaskMutations();

  const weekStart = startOfWeek(selectedDate);
  const weekEnd = addDays(weekStart, 6);
  const grid = useMemo(() => monthGrid(selectedDate), [selectedDate]);
  const gridStart = grid[0] ?? selectedDate;
  const gridEnd = grid[grid.length - 1] ?? selectedDate;

  const dayQuery = useQuery({
    queryKey: ["tasks", "date", selectedDate],
    queryFn: () => listTasksForDate(selectedDate),
    enabled: view === "day",
  });
  const weekQuery = useQuery({
    queryKey: ["tasks", "range", weekStart, weekEnd],
    queryFn: () => listTasksRange(weekStart, weekEnd),
    enabled: view === "week",
  });
  const monthQuery = useQuery({
    queryKey: ["calendar", "range", gridStart, gridEnd],
    queryFn: () => getCalendarRange(gridStart, gridEnd),
    enabled: view === "month",
  });


  const go = useCallback(
    (date: string, nextView: CalendarView = view) => {
      navigate("calendar", { date, view: nextView });
    },
    [view],
  );

  const move = useCallback(
    (direction: 1 | -1) => {
      if (view === "day") go(addDays(selectedDate, direction), view);
      else if (view === "week") go(addDays(selectedDate, direction * 7), view);
      else go(addMonths(selectedDate, direction), view);
    },
    [go, selectedDate, view],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        move(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        move(1);
      } else if (event.key.toLowerCase() === "t") {
        event.preventDefault();
        go(today, view);
      } else if (event.key === "1") {
        go(selectedDate, "day");
      } else if (event.key === "2") {
        go(selectedDate, "week");
      } else if (event.key === "3") {
        go(selectedDate, "month");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [go, move, selectedDate, today, view]);

  const addTask = async (
    title: string,
    scopeId: string | null,
    priority: number,
  ) => {
    try {
      await add.mutateAsync({ title, scopeId, priority, date: selectedDate });
      pushToast(`Task added for ${formatShortDate(selectedDate)}.`, "success");
      return true;
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), "error");
      return false;
    }
  };

  const toggleTask = (task: Task) => {
    toggle.mutate(task, {
      onSuccess: () =>
        pushToast(
          task.completedAt ? "Task marked incomplete." : "Task completed.",
          "success",
        ),
    });
  };

  const busyId = toggle.isPending ? toggle.variables?.id ?? null : null;
  const dayTasks = dayQuery.data ?? [];
  const dayPending = dayTasks.filter((task) => !task.completedAt);
  const dayCompleted = dayTasks.filter((task) => task.completedAt);
  const weekTasks = weekQuery.data ?? [];
  const weekGrouped = groupTasks(weekTasks);
  const weekCompletedCount = weekTasks.filter((task) => task.completedAt).length;
  const weekActiveDays = new Set(
    weekTasks
      .filter(
        (task) =>
          task.completedOn &&
          task.completedOn >= weekStart &&
          task.completedOn <= weekEnd,
      )
      .map((task) => task.completedOn),
  ).size;
  const monthSummary = new Map(
    (monthQuery.data ?? []).map((summary) => [summary.date, summary]),
  );
  const monthKey = selectedDate.slice(0, 7);
  const monthDays = (monthQuery.data ?? []).filter((day) =>
    day.date.startsWith(monthKey),
  );
  const monthTotal = monthDays.reduce((sum, day) => sum + day.total, 0);
  const monthCompletedCount = monthDays.reduce(
    (sum, day) => sum + day.completed,
    0,
  );
  const monthActiveDays = monthDays.filter((day) => day.completed > 0).length;
  const monthBestDay = monthDays.reduce<DaySummary | null>(
    (best, day) =>
      day.completed > 0 && (!best || day.completed > best.completed) ? day : best,
    null,
  );

  const label =
    view === "day"
      ? formatLongDate(fromISODate(selectedDate))
      : view === "week"
        ? `${formatShortDate(weekStart)} – ${formatShortDate(weekEnd)}`
        : formatMonthYear(selectedDate);

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            Calendar
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
            {label}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-xl border border-line bg-surface p-0.5">
            {VIEWS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => go(selectedDate, item.key)}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                  view === item.key
                    ? "bg-accent-soft text-accent-strong"
                    : "text-muted hover:text-ink",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-0.5">
            <button
              type="button"
              aria-label="Previous period"
              onClick={() => move(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => go(today, view)}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface-2 hover:text-ink"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next period"
              onClick={() => move(1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {view === "day" ? (
        <>
          <TaskComposer
            scopes={scopesQuery.data ?? []}
            onAdd={addTask}
            inputRef={composerRef}
          />
          {dayQuery.isLoading ? (
            <Spinner label="Loading tasks…" />
          ) : dayQuery.error ? (
            <div className="rounded-2xl border border-danger/25 bg-danger/5 px-4 py-3 text-sm text-danger">
              {dayQuery.error instanceof Error
                ? dayQuery.error.message
                : String(dayQuery.error)}
            </div>
          ) : (
            <>
              <PeriodStats
                eyebrow="This day"
                period={isToday(selectedDate) ? "Today" : formatShortDate(selectedDate)}
                total={dayTasks.length}
                completed={dayCompleted.length}
              />
              <TaskSection
                title={isToday(selectedDate) ? "Today" : formatShortDate(selectedDate)}
                subtitle="Planned for this date."
                tasks={dayPending}
                onToggle={toggleTask}
                onEdit={setEditing}
                onDelete={setDeleting}
                busyId={busyId}
                onReorder={(ids) => reorder.mutate(ids)}
              />
              {dayCompleted.length > 0 ? (
                <TaskSection
                  title="Completed"
                  tasks={dayCompleted}
                  onToggle={toggleTask}
                  onEdit={setEditing}
                  onDelete={setDeleting}
                  completedLabel
                  busyId={busyId}
                />
              ) : null}
              {dayTasks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line-strong bg-surface/40 px-5 py-8 text-center text-xs text-muted">
                  No tasks on this day. Add one above, or press{" "}
                  <kbd className="rounded border border-line bg-canvas px-1 font-mono text-[10px]">←</kbd>{" "}
                  /{" "}
                  <kbd className="rounded border border-line bg-canvas px-1 font-mono text-[10px]">→</kbd>{" "}
                  to move through the calendar.
                </div>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {view === "week" ? (
        <>
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="grid grid-cols-7 border-b border-line bg-surface-2/30">
            {weekDates(selectedDate).map((date) => (
              <button
                key={date}
                type="button"
                onClick={() => go(date, "day")}
                className={cn(
                  "border-l border-line px-2 py-2 text-left first:border-l-0",
                  isToday(date) && "bg-accent-soft/40",
                  isWeekend(date) && "bg-surface-2/20",
                )}
              >
                <div className="text-[10px] font-medium uppercase tracking-wider text-faint">
                  {new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(
                    fromISODate(date),
                  )}
                </div>
                <div
                  className={cn(
                    "mt-0.5 text-[13px] font-semibold",
                    isToday(date) ? "text-accent-strong" : "text-ink",
                  )}
                >
                  {fromISODate(date).getDate()}
                </div>
              </button>
            ))}
          </div>
          {weekQuery.isLoading ? (
            <div className="px-4 py-6">
              <Spinner label="Loading week…" />
            </div>
          ) : (
            <div className="grid min-h-[340px] grid-cols-7">
              {weekDates(selectedDate).map((date) => {
                const tasks = weekGrouped.get(date) ?? [];
                const completed = tasks.filter((task) => task.completedAt).length;
                return (
                  <div
                    key={date}
                    className={cn(
                      "flex flex-col gap-1 border-l border-line p-1.5 first:border-l-0",
                      isToday(date) && "bg-accent-soft/20",
                    )}
                  >
                    {tasks.slice(0, 4).map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => go(date, "day")}
                        title={task.title}
                        className={cn(
                          "truncate rounded-md border px-1.5 py-1 text-left text-[10px] leading-4 transition",
                          task.completedAt
                            ? "border-line bg-surface-2/40 text-faint line-through"
                            : "border-line bg-canvas text-muted hover:border-accent/30 hover:text-ink",
                        )}
                      >
                        {task.title}
                      </button>
                    ))}
                    {tasks.length > 4 ? (
                      <button
                        type="button"
                        onClick={() => go(date, "day")}
                        className="px-1 text-left text-[9px] font-medium text-faint hover:text-accent-strong"
                      >
                        +{tasks.length - 4} more
                      </button>
                    ) : null}
                    {tasks.length > 0 ? (
                      <span className="mt-auto px-1 text-[9px] text-faint">
                        {completed}/{tasks.length}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        {!weekQuery.isLoading ? (
          <PeriodStats
            eyebrow="This week"
            period={`${formatShortDate(weekStart)} – ${formatShortDate(weekEnd)}`}
            total={weekTasks.length}
            completed={weekCompletedCount}
            detail={
              weekActiveDays > 0
                ? `${weekActiveDays} active ${weekActiveDays === 1 ? "day" : "days"}`
                : undefined
            }
          />
        ) : null}
        </>
      ) : null}

      {view === "month" ? (
        <>
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="grid grid-cols-7 border-b border-line bg-surface-2/30">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
              <div
                key={day}
                className="border-l border-line px-2 py-2 text-[10px] font-medium uppercase tracking-wider text-faint first:border-l-0"
              >
                {day}
              </div>
            ))}
          </div>
          {monthQuery.isLoading ? (
            <div className="px-4 py-6">
              <Spinner label="Loading month…" />
            </div>
          ) : (
            <div className="grid grid-cols-7">
              {grid.map((date) => (
                <DayCell
                  key={date}
                  date={date}
                  summary={monthSummary.get(date)}
                  inMonth={
                    fromISODate(date).getMonth() ===
                    fromISODate(selectedDate).getMonth()
                  }
                  onOpen={() => go(date, "day")}
                />
              ))}
            </div>
          )}
        </section>
        {!monthQuery.isLoading ? (
          <PeriodStats
            eyebrow="This month"
            period={formatMonthYear(selectedDate)}
            total={monthTotal}
            completed={monthCompletedCount}
            detail={
              monthActiveDays > 0
                ? `${monthActiveDays} active ${
                    monthActiveDays === 1 ? "day" : "days"
                  }${monthBestDay ? ` · best ${monthBestDay.completed}` : ""}`
                : undefined
            }
          />
        ) : null}
        </>
      ) : null}

      <DailyLearnings date={selectedDate} />

      <DayIdeas date={today} title="Today's Ideas" />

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
