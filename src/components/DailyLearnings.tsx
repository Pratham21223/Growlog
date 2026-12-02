import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDailyLearning, saveDailyLearning } from "@/lib/api";
import { formatShortDate } from "@/lib/dates";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function DailyLearnings({ date }: { date: string }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["learnings", date],
    queryFn: () => getDailyLearning(date),
  });
  const [text, setText] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const textRef = useRef("");
  const savedRef = useRef("");
  const savingRef = useRef<string | null>(null);
  const revisionRef = useRef(0);

  useEffect(() => {
    if (!query.isSuccess) return;
    const loaded = query.data ?? "";
    revisionRef.current += 1;
    textRef.current = loaded;
    savedRef.current = loaded;
    savingRef.current = null;
    setText(loaded);
    setStatus("idle");
  }, [date, query.data, query.isSuccess]);

  const save = (targetDate: string, value: string) => {
    const revision = ++revisionRef.current;
    savingRef.current = value;
    setStatus("saving");
    void saveDailyLearning(targetDate, value)
      .then(() => {
        if (revision !== revisionRef.current) return;
        savedRef.current = value;
        savingRef.current = null;
        setStatus(textRef.current === value ? "saved" : "idle");
        // The monthly file is a normal vault note, so refresh note lists so it
        // appears immediately without waiting for a manual reload.
        void queryClient.invalidateQueries({ queryKey: ["notes"] });
      })
      .catch(() => {
        if (revision !== revisionRef.current) return;
        savingRef.current = null;
        setStatus("error");
      });
  };

  useEffect(() => {
    if (!query.isSuccess) return;
    const value = text;
    if (value === savedRef.current || value === savingRef.current) return;
    const timer = window.setTimeout(() => {
      if (value === savedRef.current || value === savingRef.current) return;
      save(date, value);
    }, 700);
    return () => window.clearTimeout(timer);
    // `save` is intentionally not a dependency: it should only follow edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, date, query.isSuccess]);

  const flush = () => {
    if (!query.isSuccess) return;
    if (text === savedRef.current || text === savingRef.current) return;
    save(date, text);
  };

  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "saved"
        ? "Saved"
        : status === "error"
          ? "Could not save"
          : formatShortDate(date);

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-[13px] font-semibold text-ink">Today's Learnings</h2>
        <span
          aria-live="polite"
          className={
            status === "error"
              ? "text-[10px] font-medium text-danger"
              : "text-[10px] text-faint"
          }
        >
          {statusLabel}
        </span>
      </div>
      <div className="px-4 py-3">
        <textarea
          value={text}
          onChange={(event) => {
            textRef.current = event.target.value;
            setText(event.target.value);
            if (status !== "idle") setStatus("idle");
          }}
          onBlur={flush}
          rows={3}
          placeholder="Write a short learning, insight, or takeaway…"
          aria-label={`Learning for ${formatShortDate(date)}`}
          className="w-full resize-y bg-transparent text-[13px] leading-5 text-ink outline-none placeholder:text-faint"
        />
      </div>
    </section>
  );
}
