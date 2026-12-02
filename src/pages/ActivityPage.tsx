import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getActivity,
  getActivityDay,
  type ActivityPayload,
  type Task,
} from "@/lib/api";
import {
  addDays,
  daysBetween,
  formatFullDate,
  formatShortDate,
  fromISODate,
  startOfWeek,
  todayISO,
  toISODate,
} from "@/lib/dates";
import { Spinner } from "@/components/ui";
import { DayIdeas } from "@/components/DayIdeas";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const HEAT_LEVELS = [
  "var(--growlog-heat-0)",
  "var(--growlog-heat-1)",
  "var(--growlog-heat-2)",
  "var(--growlog-heat-3)",
  "var(--growlog-heat-4)",
];

function heatVar(count: number) {
  if (count <= 0) return HEAT_LEVELS[0];
  if (count <= 2) return HEAT_LEVELS[1];
  if (count <= 4) return HEAT_LEVELS[2];
  if (count === 5) return HEAT_LEVELS[3];
  return HEAT_LEVELS[4];
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line bg-surface p-4",
        accent && "border-accent/25 bg-accent-soft/30",
      )}
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
        {label}
      </span>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-ink">
        {value}
      </div>
    </div>
  );
}

function formatTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function DayDetail({ date }: { date: string }) {
  const query = useQuery({
    queryKey: ["activity", "day", date],
    queryFn: () => getActivityDay(date),
  });

  return (
    <section className="rounded-2xl border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">
            {formatFullDate(date)}
          </h2>
          <p className="mt-0.5 text-[11px] text-muted">
            {query.data?.length ?? 0} completed task
            {(query.data?.length ?? 0) === 1 ? "" : "s"}
          </p>
        </div>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-faint">
          {date}
        </span>
      </div>
      <div className="border-t border-line">
        {query.isLoading ? (
          <div className="px-4 py-5">
            <Spinner label="Loading day…" />
          </div>
        ) : query.data && query.data.length > 0 ? (
          query.data.map((task: Task) => (
            <div
              key={task.id}
              className="flex items-start gap-2.5 border-t border-line px-4 py-2.5 first:border-t-0"
            >
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-ink">{task.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
                  {task.scopeName ? (
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: task.scopeColor ?? "#2e7d4f" }}
                      />
                      {task.scopeName}
                    </span>
                  ) : null}
                  <span>completed {formatTime(task.completedAt)}</span>
                  {task.scheduledDate !== date ? (
                    <span>· scheduled {formatShortDate(task.scheduledDate)}</span>
                  ) : null}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="px-4 py-5 text-xs text-faint">
            No completed tasks on this day. An active day needs at least one
            completion.
          </div>
        )}
      </div>
    </section>
  );
}

function Heatmap({
  payload,
  selectedDate,
  onSelect,
}: {
  payload: ActivityPayload;
  selectedDate: string;
  onSelect: (date: string) => void;
}) {
  const rangeStart = payload.rangeStart;
  const rangeEnd = payload.rangeEnd;
  const paddedStart = startOfWeek(rangeStart);
  const paddedEnd = addDays(startOfWeek(rangeEnd), 6);
  const weeks = useMemo(
    () => Math.ceil((daysBetween(paddedStart, paddedEnd) + 1) / 7),
    [paddedEnd, paddedStart],
  );
  const counts = useMemo(
    () => new Map(payload.days.map((day) => [day.date, day.completed])),
    [payload.days],
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  // On phones the year is wider than the screen. Start at the newest week so
  // today is visible immediately, while still allowing a swipe back in time.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollLeft = element.scrollWidth;
  }, [weeks]);

  const cells = useMemo(() => {
    return Array.from({ length: weeks * 7 }, (_, index) => {
      const date = addDays(paddedStart, index);
      const inRange = date >= rangeStart && date <= rangeEnd;
      return {
        date,
        inRange,
        count: counts.get(date) ?? 0,
      };
    });
  }, [counts, paddedStart, rangeEnd, rangeStart, weeks]);

  const monthLabels = useMemo(() => {
    const labels: { label: string; column: number }[] = [];
    let lastColumn = -1;
    const end = fromISODate(rangeEnd);
    const start = fromISODate(rangeStart);
    let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cursor <= end) {
      const monthStart = toISODate(cursor);
      const isPartialStart =
        cursor.getMonth() === start.getMonth() && monthStart < rangeStart;
      if (!isPartialStart) {
        const labelDate = monthStart < rangeStart ? rangeStart : monthStart;
        const column = Math.floor(daysBetween(paddedStart, labelDate) / 7) + 1;
        // Keep labels from colliding when the window starts mid-month.
        if (lastColumn === -1 || column - lastColumn >= 2) {
          lastColumn = column;
          labels.push({
            label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(
              cursor,
            ),
            column,
          });
        }
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
    return labels;
  }, [paddedStart, rangeEnd, rangeStart]);

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">Last Year</h2>
        <div className="flex items-center gap-1.5 text-[10px] text-faint">
          <span>Less</span>
          {HEAT_LEVELS.map((color) => (
            <span
              key={color}
              className="h-3.5 w-3.5 rounded-[3px]"
              style={{ backgroundColor: color }}
            />
          ))}
          <span>More</span>
        </div>
      </div>

      <div ref={scrollRef} className="mt-4 overflow-x-auto pb-1 md:overflow-x-visible">
        <div className="flex min-w-[620px] gap-2 md:min-w-0">
        <div
          className="grid w-7 shrink-0 gap-[3px] pt-5 text-[9px] text-faint"
          style={{ gridTemplateRows: "repeat(7, minmax(0, 1fr))" }}
        >
          {WEEKDAYS.map((day, index) => (
            <span key={day} className="flex items-center">
              {index === 0 || index === 2 || index === 4 ? day : ""}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="relative mb-1 h-4"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
              gap: "3px",
            }}
          >
            {monthLabels.map((item) => (
              <span
                key={item.label + item.column}
                className="whitespace-nowrap text-[9px] text-faint"
                style={{ gridColumnStart: item.column }}
              >
                {item.label}
              </span>
            ))}
          </div>
          <div
            className="grid w-full gap-[3px]"
            style={{
              gridAutoFlow: "column",
              gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
              gridTemplateRows: "repeat(7, auto)",
            }}
          >
            {cells.map((cell) => {
              if (!cell.inRange) {
                return <span key={cell.date} className="aspect-square w-full" />;
              }
              const selected = cell.date === selectedDate;
              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => onSelect(cell.date)}
                  title={`${formatFullDate(cell.date)}: ${cell.count} completed`}
                  aria-label={`${formatFullDate(cell.date)}: ${cell.count} completed tasks`}
                  aria-pressed={selected}
                  className={cn(
                    "aspect-square w-full rounded-[3px] transition hover:scale-110 hover:ring-1 hover:ring-accent/60",
                    selected && "ring-1 ring-accent ring-offset-1 ring-offset-surface",
                  )}
                  style={{ backgroundColor: heatVar(cell.count) }}
                />
              );
            })}
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}

export function ActivityPage() {
  const today = todayISO();
  const [selectedDate, setSelectedDate] = useState(today);

  const query = useQuery({
    queryKey: ["activity"],
    queryFn: getActivity,
  });

  const payload = query.data;

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            Activity
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
            Consistency over time
          </h1>
        </div>
      </header>

      {query.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading activity…" />
        </div>
      ) : query.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {query.error instanceof Error ? query.error.message : String(query.error)}
        </div>
      ) : payload ? (
        <>
          <section className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Current streak"
              value={`${payload.streaks.current}d`}
              accent
            />
            <StatCard
              label="Longest streak"
              value={`${payload.streaks.longest}d`}
            />
            <StatCard
              label="Active days"
              value={payload.streaks.totalActiveDays}
            />
          </section>

          <Heatmap
            payload={payload}
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
          />

          <DayDetail date={selectedDate} />
          <DayIdeas date={selectedDate} title="Notes Created" />
        </>
      ) : null}
    </div>
  );
}
