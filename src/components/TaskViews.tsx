import { useEffect, useRef, useState, type DragEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Flag,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  createTask,
  deleteTask,
  reorderTasks,
  setTaskCompleted,
  updateTask,
  type Scope,
  type Task,
} from "@/lib/api";
import { useToast } from "@/lib/toast";
import { Button, Dialog, Field, Input } from "@/components/ui";
import { ScopeSelect } from "@/components/ScopeSelect";
import { PrioritySelect } from "@/components/PrioritySelect";
import { PRIORITY_COLORS, PRIORITY_LABELS } from "@/lib/priorities";
import { notifyTasksChanged } from "@/lib/sync";
import { cn } from "@/lib/utils";

function ScopeChip({ task }: { task: Task }) {
  if (!task.scopeName) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: task.scopeColor ?? "#2e7d4f" }}
      />
      {task.scopeName}
    </span>
  );
}

export function TaskRow({
  task,
  busy,
  onToggle,
  onEdit,
  onDelete,
  carriedLabel,
  canReorder = false,
  dragging = false,
  dragOver = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onPointerDragStart,
}: {
  task: Task;
  busy?: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  carriedLabel?: boolean;
  canReorder?: boolean;
  dragging?: boolean;
  dragOver?: boolean;
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onDrop?: (event: DragEvent<HTMLDivElement>) => void;
  onPointerDragStart?: (event: React.PointerEvent<HTMLButtonElement>) => void;
}) {
  const completed = Boolean(task.completedAt);
  const clickTimer = useRef<number | null>(null);
  const didDragRef = useRef(false);

  useEffect(() => {
    return () => {
      if (clickTimer.current) window.clearTimeout(clickTimer.current);
    };
  }, []);

  const isControl = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(target.closest("button, input, a, [role='checkbox']"));

  return (
    <div
      data-task-id={task.id}
      draggable={canReorder}
      onClick={(event) => {
        if (busy || isControl(event.target) || didDragRef.current) return;
        if (clickTimer.current) window.clearTimeout(clickTimer.current);
        clickTimer.current = window.setTimeout(() => {
          clickTimer.current = null;
          onToggle();
        }, 220);
      }}
      onDragStart={(event) => {
        didDragRef.current = true;
        onDragStart?.(event);
      }}
      onDragEnd={() => {
        onDragEnd?.();
        window.setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDoubleClick={(event) => {
        if (isControl(event.target)) return;
        if (clickTimer.current) {
          window.clearTimeout(clickTimer.current);
          clickTimer.current = null;
        }
        onEdit();
      }}
      className={cn(
        "group flex cursor-pointer items-start gap-3 border-t border-line px-4 py-3 first:border-t-0",
        completed && "bg-surface-2/20",
        dragging && "opacity-45",
        dragOver && "bg-accent-soft/25 ring-1 ring-inset ring-accent/30",
      )}
    >
      {canReorder ? (
        <button
          type="button"
          aria-label={`Reorder ${task.title}`}
          title="Drag to reorder"
          onPointerDown={onPointerDragStart}
          onDragStart={(event) => event.preventDefault()}
          onClick={(event) => event.stopPropagation()}
          className="mt-0.5 flex h-7 w-7 shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink active:cursor-grabbing md:hidden"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
      ) : null}

      <button
        type="button"
        role="checkbox"
        aria-checked={completed}
        aria-label={completed ? `Uncomplete ${task.title}` : `Complete ${task.title}`}
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        className={cn(
          "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition",
          completed
            ? "border-transparent bg-button text-button-ink"
            : "border-line-strong bg-canvas text-transparent hover:border-accent/60",
        )}
      >
        {completed ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {task.priority > 0 ? (
            <span title={`${PRIORITY_LABELS[task.priority]} priority`}>
              <Flag
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: PRIORITY_COLORS[task.priority] }}
                aria-label={`${PRIORITY_LABELS[task.priority]} priority`}
              />
            </span>
          ) : null}
          <span
            className={cn(
              "text-[13px] leading-5 text-ink",
              completed && "text-muted line-through decoration-line-strong",
            )}
          >
            {task.title}
          </span>
          <ScopeChip task={task} />
          {carriedLabel ? (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent-strong">
              completed today
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
          aria-label={`Edit ${task.title}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          aria-label={`Delete ${task.title}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function TaskComposer({
  scopes,
  onAdd,
  inputRef,
}: {
  scopes: Scope[];
  onAdd: (
    title: string,
    scopeId: string | null,
    priority: number,
  ) => Promise<boolean>;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [title, setTitle] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [priority, setPriority] = useState(0);
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const ok = await onAdd(trimmed, scopeId || null, priority);
    setSaving(false);
    if (ok) {
      setTitle("");
      setScopeId("");
      setPriority(0);
      inputRef.current?.focus();
    }
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2 shadow-[0_14px_40px_-34px_rgba(0,0,0,0.5)] transition focus-within:border-accent/40 focus-within:ring-4 focus-within:ring-accent/5 sm:flex-row"
    >
      <input
        ref={inputRef}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Add a task for today…"
        aria-label="New task title"
        className="min-w-0 flex-1 rounded-xl bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-faint"
      />
      <ScopeSelect
        scopes={scopes}
        value={scopeId}
        onChange={setScopeId}
        ariaLabel="Task scope"
        className="sm:w-[148px]"
      />
      <PrioritySelect
        value={priority}
        onChange={setPriority}
        className="sm:w-[112px]"
      />
      <Button type="submit" variant="primary" size="sm" loading={saving}>
        <Plus className="h-3.5 w-3.5" />
        Add
      </Button>
    </form>
  );
}

export function TaskEditDialog({
  open,
  onClose,
  task,
  scopes,
  onRequestDelete,
}: {
  open: boolean;
  onClose: () => void;
  task: Task | null;
  scopes: Scope[];
  onRequestDelete: (task: Task) => void;
}) {
  const [title, setTitle] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [date, setDate] = useState("");
  const [priority, setPriority] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open || !task) return;
    setTitle(task.title);
    setScopeId(task.scopeId ?? "");
    setPriority(task.priority ?? 0);
    setDate(task.scheduledDate);
    setError(null);
  }, [open, task]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!task) throw new Error("No task selected.");
      return updateTask(task.id, {
        title,
        scopeId: scopeId || null,
        scheduledDate: date,
        priority,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      notifyTasksChanged();
      pushToast("Task updated.", "success");
      onClose();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
  });

  if (!task) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit task"
      description="Changing the planned date never changes when the task was originally scheduled or completed."
      footer={
        <>
          <Button
            variant="danger"
            type="button"
            className="mr-auto"
            onClick={() => onRequestDelete(task)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="task-edit-form"
            loading={mutation.isPending}
          >
            Save task
          </Button>
        </>
      }
    >
      <form
        id="task-edit-form"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) {
            setError("Task title is required.");
            return;
          }
          mutation.mutate();
        }}
      >
        <Field label="Title">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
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
              ariaLabel="Task scope"
            />
          </Field>
          <Field label="Priority">
            <PrioritySelect value={priority} onChange={setPriority} />
          </Field>
        </div>
        <Field label="Planned date">
          <Input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            required
          />
        </Field>
        <div className="rounded-xl border border-line bg-canvas px-3 py-2.5 text-[11px] leading-5 text-muted">
          Original occurrence date:{" "}
          <span className="font-mono">{task.originalScheduledDate}</span>
          {task.completedOn ? (
            <>
              {" "}
              · Completed on <span className="font-mono">{task.completedOn}</span>
            </>
          ) : null}
        </div>
        {error ? (
          <p className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export function DeleteTaskDialog({
  open,
  onClose,
  task,
}: {
  open: boolean;
  onClose: () => void;
  task: Task | null;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const mutation = useMutation({
    mutationFn: async () => {
      if (!task) return;
      return deleteTask(task.id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      notifyTasksChanged();
      pushToast("Task deleted.", "success");
      onClose();
    },
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });

  if (!task) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete task?"
      description={`“${task.title}” will be permanently removed. Completion history for this task will disappear from activity statistics.`}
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
            <Trash2 className="h-3.5 w-3.5" />
            Delete task
          </Button>
        </>
      }
    />

  );
}

function ProgressRing({
  completed,
  total,
}: {
  completed: number;
  total: number;
}) {
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const progress = total > 0 ? Math.min(completed / total, 1) : 0;
  const done = total > 0 && completed >= total;
  return (
    <span
      className="relative flex h-5 w-5 items-center justify-center"
      title={`${completed} of ${total} done`}
      aria-label={`${completed} of ${total} tasks done`}
    >
      <svg viewBox="0 0 20 20" className="h-5 w-5 -rotate-90">
        <circle
          cx="10"
          cy="10"
          r={radius}
          fill="none"
          stroke="var(--growlog-line)"
          strokeWidth="2.5"
        />
        <circle
          cx="10"
          cy="10"
          r={radius}
          fill="none"
          stroke="var(--growlog-accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      {done ? (
        <Check className="absolute h-2.5 w-2.5 text-accent-strong" strokeWidth={3} />
      ) : null}
    </span>
  );
}

export function TaskSection({
  title,
  subtitle,
  tasks,
  empty,
  progress,
  onToggle,
  onEdit,
  onDelete,
  completedLabel,
  busyId,
  onReorder,
}: {
  title: string;
  subtitle?: string;
  tasks: Task[];
  empty?: string;
  progress?: { completed: number; total: number };
  onToggle: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  completedLabel?: boolean;
  busyId?: string | null;
  onReorder?: (ids: string[]) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  if (tasks.length === 0 && !empty) return null;

  const moveTask = (fromId: string, targetId: string) => {
    if (!onReorder || !fromId || fromId === targetId) return;
    const from = tasks.findIndex((task) => task.id === fromId);
    const to = tasks.findIndex((task) => task.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...tasks];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onReorder(next.map((task) => task.id));
  };

  const drop = (targetId: string) => {
    if (!dragId) return;
    moveTask(dragId, targetId);
  };

  // HTML5 drag events never fire on touch screens. Start a pointer drag from
  // the handle and use elementFromPoint so reordering works on phones too.
  const beginPointerDrag =
    (task: Task) => (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!onReorder || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const pointerId = event.pointerId;
      const startY = event.clientY;
      let moved = false;
      let target: string | null = null;
      setDragId(task.id);

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        if (!moved && Math.abs(moveEvent.clientY - startY) < 6) return;
        moved = true;
        moveEvent.preventDefault();
        const element = document.elementFromPoint(
          moveEvent.clientX,
          moveEvent.clientY,
        );
        const row = element?.closest<HTMLElement>("[data-task-id]");
        const next = row?.dataset.taskId ?? null;
        if (next !== target) {
          target = next;
          setOverId(next);
        }
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        setDragId(null);
        setOverId(null);
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        cleanup();
        if (moved && target) moveTask(task.id, target);
      };

      const onPointerCancel = () => cleanup();

      window.addEventListener("pointermove", onPointerMove, {
        passive: false,
      });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
    };

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-[11px] text-muted">{subtitle}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {progress && progress.total > 0 ? (
            <ProgressRing
              completed={progress.completed}
              total={progress.total}
            />
          ) : null}
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">
            {tasks.length}
          </span>
        </div>
      </div>
      {tasks.length === 0 ? (
        <div className="px-4 py-5 text-xs text-faint">
          {empty ?? "Nothing here."}
        </div>
      ) : (
        tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            busy={busyId === task.id}
            onToggle={() => onToggle(task)}
            onEdit={() => onEdit(task)}
            onDelete={() => onDelete(task)}
            carriedLabel={completedLabel}
            canReorder={Boolean(onReorder)}
            dragging={dragId === task.id}
            dragOver={overId === task.id && dragId !== task.id}
            onDragStart={(event) => {
              if (!onReorder) return;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", task.id);
              setDragId(task.id);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOverId(null);
            }}
            onDragOver={(event) => {
              if (!onReorder || !dragId || dragId === task.id) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setOverId(task.id);
            }}
            onDrop={(event) => {
              event.preventDefault();
              drop(task.id);
              setDragId(null);
              setOverId(null);
            }}
            onPointerDragStart={beginPointerDrag(task)}
          />
        ))
      )}
    </section>
  );
}

export function useTaskMutations() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["today"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["calendar"] });
    void queryClient.invalidateQueries({ queryKey: ["activity"] });
    void queryClient.invalidateQueries({ queryKey: ["scopes"] });
    notifyTasksChanged();
  };

  const toggle = useMutation({
    mutationFn: (task: Task) => setTaskCompleted(task.id, !task.completedAt),
    onSuccess: invalidate,
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });

  const add = useMutation({
    mutationFn: (input: {
      title: string;
      scopeId: string | null;
      date: string;
      priority?: number;
    }) =>
      createTask({
        title: input.title,
        scopeId: input.scopeId,
        scheduledDate: input.date,
        priority: input.priority ?? 0,
      }),
    onSuccess: invalidate,
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => reorderTasks(ids),
    onSuccess: invalidate,
    onError: (cause) =>
      pushToast(cause instanceof Error ? cause.message : String(cause), "error"),
  });

  return { toggle, add, reorder, invalidate };
}

export function TaskEmptyState({ onFocus }: { onFocus: () => void }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-5 py-8 text-center">
      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent-strong">
        <Check className="h-4 w-4" />
      </div>
      <h3 className="mt-3 text-sm font-medium text-ink">A clear day</h3>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted">
        Add the first task that would make today count.
      </p>
      <Button variant="secondary" size="sm" className="mt-4" onClick={onFocus}>
        <Plus className="h-3.5 w-3.5" />
        Add a task
      </Button>
    </div>
  );
}

export function UndoCompletedHint({ task }: { task: Task }) {
  if (!task.completedAt) return null;
  return <Undo2 className="h-3 w-3 text-faint" />;
}
