import { X } from "lucide-react";
import { Button } from "@/components/ui";

export function ContinueReadingPrompt({
  noteTitle,
  section,
  onContinue,
  onStartOver,
  onDismiss,
}: {
  noteTitle: string;
  section: string;
  onContinue: () => void;
  onStartOver: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface-2/65 px-4 py-3.5 shadow-[0_12px_35px_-26px_rgba(0,0,0,0.55)]">
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss continue reading"
        title="Dismiss"
        className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-lg text-faint transition hover:bg-surface hover:text-ink"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <h2 className="pr-8 text-sm font-semibold text-ink">Continue reading</h2>
      <p className="mt-1 max-w-[65ch] pr-8 text-xs leading-5 text-muted">
        <span className="text-ink/80">{noteTitle || "This note"}</span>
        <span className="px-1.5 text-faint">→</span>
        <span>{section || "Saved reading position"}</span>
      </p>
      <div className="mt-3 flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onStartOver}>
          Start over
        </Button>
        <Button variant="primary" size="sm" onClick={onContinue}>
          Continue
        </Button>
      </div>
    </div>
  );
}
