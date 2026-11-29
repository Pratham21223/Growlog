import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { listNotesCreatedOn, type NoteSummary } from "@/lib/api";
import { navigate } from "@/lib/router";
import { isToday } from "@/lib/dates";
import { Spinner } from "@/components/ui";

function formatCreatedTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function NoteRow({ note }: { note: NoteSummary }) {
  return (
    <button
      type="button"
      onClick={() => navigate("vault", { note: note.id })}
      title={note.title}
      className="group flex w-full items-center gap-3 border-t border-line px-4 py-3 text-left transition first:border-t-0 hover:bg-surface-2/50"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-ink">
          {note.title}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: note.scopeColor ?? "var(--growlog-line-strong)",
              }}
            />
            {note.scopeName ?? "Default"}
          </span>
          <span>Created {formatCreatedTime(note.createdAt)}</span>
        </div>
      </div>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink" />
    </button>
  );
}

export function DayIdeas({
  date,
  title,
}: {
  date: string;
  title?: string;
}) {
  const query = useQuery({
    queryKey: ["notes", "created-on", date],
    queryFn: () => listNotesCreatedOn(date),
  });
  const notes = query.data ?? [];
  const heading = title ?? (isToday(date) ? "Today's Ideas" : "Ideas");

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-[13px] font-semibold text-ink">{heading}</h2>
        {query.isLoading ? (
          <Spinner />
        ) : (
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">
            {notes.length}
          </span>
        )}
      </div>

      {query.isLoading ? null : query.error ? (
        <p className="px-4 py-3 text-[11px] text-danger">
          {query.error instanceof Error
            ? query.error.message
            : String(query.error)}
        </p>
      ) : notes.length === 0 ? (
        <p className="px-4 py-3 text-[11px] text-faint">
          {isToday(date)
            ? "No notes created today yet. New notes will appear here."
            : "No notes created on this day."}
        </p>
      ) : (
        notes.map((note) => <NoteRow key={note.id} note={note} />)
      )}
    </section>
  );
}
