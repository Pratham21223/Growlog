import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarClock,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Square,
} from "lucide-react";
import {
  createRecurrenceRule,
  listRecurrenceRules,
  listScopes,
  pauseRecurrenceRule,
  resumeRecurrenceRule,
  stopRecurrenceRule,
  updateRecurrenceRule,
  type RecurrenceInput,
  type RecurrenceRule,
  type Scope,
} from "@/lib/api";
import { navigate } from "@/lib/router";
import { useToast } from "@/lib/toast";
import { todayISO, formatShortDate } from "@/lib/dates";
import { Badge, Button, Dialog, EmptyState, Field, Input, Spinner, Textarea } from "@/components/ui";
import { ScopeSelect } from "@/components/ScopeSelect";
import { SelectMenu } from "@/components/SelectMenu";
import { cn } from "@/lib/utils";

const WEEKDAYS = [
  { label: "Mon", bit: 1 },
  { label: "Tue", bit: 2 },
  { label: "Wed", bit: 4 },
  { label: "Thu", bit: 8 },
  { label: "Fri", bit: 16 },
  { label: "Sat", bit: 32 },
  { label: "Sun", bit: 64 },
];

function ScheduleBadge({ rule }: { rule: RecurrenceRule }) {
  return (
    <Badge tone={rule.isActive ? "accent" : "neutral"}>
      {rule.isActive ? "Active" : "Paused"}
    </Badge>
  );
}

function RuleCard({
  rule,
  onEdit,
  onStop,
  onPause,
  onResume,
}: {
  rule: RecurrenceRule;
  onEdit: () => void;
  onStop: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
          style={{
            color: rule.scopeColor ?? "#2e7d4f",
            backgroundColor: `color-mix(in srgb, ${rule.scopeColor ?? "#2e7d4f"} 14%, transparent)`,
          }}
        >
          <Repeat className="h-[18px] w-[18px]" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">{rule.title}</h3>
            <ScheduleBadge rule={rule} />
            {rule.scopeName ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: rule.scopeColor ?? "#2e7d4f" }}
                />
                {rule.scopeName}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted">{rule.scheduleDescription}</p>
          {rule.description ? (
            <p className="mt-1 line-clamp-1 text-[11px] text-faint">{rule.description}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-faint">
            <span>
              since <span className="font-mono">{rule.startDate}</span>
            </span>
            {rule.endDate ? (
              <span>
                until <span className="font-mono">{rule.endDate}</span>
              </span>
            ) : null}
            <span>
              {rule.occurrenceCount} occurrences · {rule.pendingCount} pending
            </span>
            {rule.nextDate ? (
              <span className="text-accent-strong">
                next {formatShortDate(rule.nextDate)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {rule.isActive ? (
            <button
              type="button"
              onClick={onPause}
              title="Pause recurrence"
              aria-label="Pause recurrence"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-surface-2 hover:text-ink"
            >
              <Pause className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onResume}
              title="Resume recurrence"
              aria-label="Resume recurrence"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-accent-soft hover:text-accent-strong"
            >
              <Play className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            title="Edit recurrence"
            aria-label="Edit recurrence"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-surface-2 hover:text-ink"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onStop}
            title="Stop recurrence"
            aria-label="Stop recurrence"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-danger/10 hover:text-danger"
          >
            <Square className="h-3 w-3" />
          </button>
        </div>
      </div>
    </article>
  );
}

function RuleFormDialog({
  open,
  onClose,
  rule,
  scopes,
}: {
  open: boolean;
  onClose: () => void;
  rule: RecurrenceRule | null;
  scopes: Scope[];
}) {
  const [title, setTitle] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [description, setDescription] = useState("");
  const [frequency, setFrequency] = useState<"daily" | "weekly">("daily");
  const [weekdays, setWeekdays] = useState(127);
  const [startDate, setStartDate] = useState(todayISO());
  const [endDate, setEndDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setTitle(rule?.title ?? "");
    setScopeId(rule?.scopeId ?? "");
    setDescription(rule?.description ?? "");
    setFrequency(rule?.frequency ?? "daily");
    setWeekdays(rule?.weekdays ?? 127);
    setStartDate(rule?.startDate ?? todayISO());
    setEndDate(rule?.endDate ?? "");
    setError(null);
  }, [open, rule]);

  const mutation = useMutation({
    mutationFn: async () => {
      const input: RecurrenceInput = {
        title,
        scopeId: scopeId || null,
        description,
        frequency,
        weekdays: frequency === "daily" ? 127 : weekdays,
        startDate,
        endDate: endDate || null,
      };
      return rule ? updateRecurrenceRule(rule.id, input) : createRecurrenceRule(input);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recurrence"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast(rule ? "Recurrence updated." : "Recurring task created.", "success");
      onClose();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
  });

  const toggleDay = (bit: number) => {
    setWeekdays((value) => (value & bit ? value & ~bit : value | bit));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={rule ? "Edit recurrence" : "New recurring task"}
      description="Each scheduled date creates an independent task. Missed occurrences stay on their original date."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="recurrence-form"
            loading={mutation.isPending}
          >
            {rule ? "Save rule" : "Create rule"}
          </Button>
        </>
      }
    >
      <form
        id="recurrence-form"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (!title.trim()) {
            setError("Title is required.");
            return;
          }
          if (frequency === "weekly" && weekdays === 0) {
            setError("Select at least one weekday.");
            return;
          }
          mutation.mutate();
        }}
      >
        <Field label="Title">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Solve 2 problems"
            maxLength={200}
            required
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Scope">
            <ScopeSelect
              scopes={scopes}
              value={scopeId}
              onChange={setScopeId}
              ariaLabel="Rule scope"
            />
          </Field>
          <Field label="Frequency">
            <SelectMenu
              value={frequency}
              onChange={(value) =>
                setFrequency(value as "daily" | "weekly")
              }
              ariaLabel="Frequency"
              options={[
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Selected weekdays" },
              ]}
            />
          </Field>
        </div>

        {frequency === "weekly" ? (
          <Field label="Repeat on">
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day) => (
                <button
                  key={day.bit}
                  type="button"
                  onClick={() => toggleDay(day.bit)}
                  aria-pressed={(weekdays & day.bit) !== 0}
                  className={cn(
                    "h-8 rounded-lg border px-2.5 text-[11px] font-medium transition",
                    weekdays & day.bit
                      ? "border-accent/40 bg-accent-soft text-accent-strong"
                      : "border-line bg-canvas text-muted hover:text-ink",
                  )}
                >
                  {day.label}
                </button>
              ))}
            </div>
          </Field>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start date">
            <Input
              type="date"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
              required
            />
          </Field>
          <Field label="End date" hint="Optional">
            <Input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </Field>
        </div>

        <Field label="Description" hint="Optional">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Any details that should follow every occurrence?"
            rows={2}
            maxLength={500}
          />
        </Field>

        {error ? (
          <p className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function StopRuleDialog({
  open,
  onClose,
  rule,
}: {
  open: boolean;
  onClose: () => void;
  rule: RecurrenceRule | null;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const mutation = useMutation({
    mutationFn: async () => {
      if (!rule) return;
      return stopRecurrenceRule(rule.id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recurrence"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      pushToast("Recurrence stopped. Existing occurrences were kept.", "success");
      onClose();
    },
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });

  if (!rule) return null;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Stop “${rule.title}”?`}
      description="No new occurrences will be generated. Existing pending and completed tasks remain untouched."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            type="button"
            loading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <Square className="h-3.5 w-3.5" />
            Stop recurrence
          </Button>
        </>
      }
    >
      <p className="text-xs leading-5 text-muted">
        This is the safe alternative to deletion. Historical occurrences and any
        incomplete tasks stay on their original dates.
      </p>
    </Dialog>
  );
}

export function RecurringPage() {
  const query = useQuery({ queryKey: ["recurrence"], queryFn: listRecurrenceRules });
  const scopes = useQuery({
    queryKey: ["scopes"],
    queryFn: () => listScopes(),
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RecurrenceRule | null>(null);
  const [stopping, setStopping] = useState<RecurrenceRule | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const pause = useMutation({
    mutationFn: pauseRecurrenceRule,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recurrence"] });
      pushToast("Recurrence paused.", "success");
    },
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });
  const resume = useMutation({
    mutationFn: resumeRecurrenceRule,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recurrence"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      pushToast("Recurrence resumed; paused days were skipped.", "success");
    },
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });

  const rules = query.data ?? [];
  const activeCount = useMemo(
    () => rules.filter((rule) => rule.isActive).length,
    [rules],
  );

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5 px-4 py-5 sm:px-6 lg:px-10 lg:py-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => navigate("today")}
            className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Today
          </button>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-faint">
            Recurring tasks
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink">
            Keep the important things repeating
          </h1>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New rule
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
        <Badge tone="accent">{activeCount} active</Badge>
        <Badge>{rules.length} total</Badge>
      </div>

      {query.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading recurring tasks…" />
        </div>
      ) : query.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {query.error instanceof Error ? query.error.message : String(query.error)}
        </div>
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-4 w-4" />}
          title="No recurring tasks yet"
          body="Start with a daily practice, a weekday habit, or a weekly review. Missed occurrences stay on their scheduled date in the calendar."
          action={
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Create a rule
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {rules.map((rule) => (
            <RuleCard
              key={rule.id}
              rule={rule}
              onEdit={() => {
                setEditing(rule);
                setFormOpen(true);
              }}
              onStop={() => setStopping(rule)}
              onPause={() => pause.mutate(rule.id)}
              onResume={() => resume.mutate(rule.id)}
            />
          ))}
        </div>
      )}

      <RuleFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        rule={editing}
        scopes={scopes.data ?? []}
      />
      <StopRuleDialog
        open={Boolean(stopping)}
        onClose={() => setStopping(null)}
        rule={stopping}
      />
    </div>
  );
}
