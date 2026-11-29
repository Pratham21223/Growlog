import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check } from "lucide-react";
import {
  getLearningNote,
  saveLearningNote,
  type LearningNote,
} from "@/lib/api";
import { formatShortDate, isToday } from "@/lib/dates";
import { Button, Spinner } from "@/components/ui";
import { cn } from "@/lib/utils";

function formatSavedTime(value: Date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

export function LearningNoteBox({ date }: { date: string }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [cleared, setCleared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedDateRef = useRef<string | null>(null);
  const currentDateRef = useRef(date);
  const savingRef = useRef(false);
  currentDateRef.current = date;

  const query = useQuery({
    queryKey: ["learning-note", date],
    queryFn: () => getLearningNote(date),
  });

  useEffect(() => {
    loadedDateRef.current = null;
    setBody("");
    setDirty(false);
    setSavedAt(null);
    setCleared(false);
    setError(null);
  }, [date]);

  useEffect(() => {
    if (!query.isSuccess || loadedDateRef.current === date) return;
    setBody(query.data?.body ?? "");
    setDirty(false);
    loadedDateRef.current = date;
  }, [date, query.data, query.isSuccess]);

  const mutation = useMutation({
    mutationFn: (input: { date: string; body: string }) =>
      saveLearningNote(input),
    onSuccess: (saved: LearningNote | null, input) => {
      queryClient.setQueryData(["learning-note", input.date], saved);
      if (input.date !== currentDateRef.current) return;
      setDirty(false);
      setError(null);
      setCleared(!saved);
      setSavedAt(new Date());
    },
    onError: (cause, input) => {
      if (input.date !== currentDateRef.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    },
    onSettled: () => {
      savingRef.current = false;
    },
  });

  const save = () => {
    if (!dirty || savingRef.current) return;
    savingRef.current = true;
    mutation.mutate({ date, body });
  };

  const label = isToday(date)
    ? "What I learned today"
    : `What I learned on ${formatShortDate(date)}`;

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
            <BookOpen className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold text-ink">
              {label}
            </h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Keep the idea, not just the task.
            </p>
          </div>
        </div>
        {query.isLoading ? <Spinner /> : null}
        {savedAt && !dirty ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent-strong">
            <Check className="h-3 w-3" />
            {cleared ? "Cleared" : `Saved ${formatSavedTime(savedAt)}`}
          </span>
        ) : null}
      </div>

      <div className="p-3">
        <textarea
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            setDirty(true);
            setError(null);
            setCleared(false);
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              save();
            }
          }}
          onBlur={save}
          rows={4}
          maxLength={20_000}
          placeholder="Today I learned…&#10;&#10;A concept, a trick, or a mistake worth remembering."
          aria-label={label}
          className="w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2.5 text-[13px] leading-6 text-ink outline-none transition placeholder:text-faint focus:border-accent/60 focus:bg-surface"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span
            className={cn(
              "text-[10px]",
              error ? "text-danger" : "text-faint",
            )}
          >
            {error ??
              (dirty
                ? "Unsaved changes · Ctrl+Enter to save"
                : "Saved with this day in your calendar.")}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={save}
            disabled={!dirty}
            loading={mutation.isPending}
          >
            {body.trim() ? "Save learning" : "Clear note"}
          </Button>
        </div>
      </div>
    </section>
  );
}
