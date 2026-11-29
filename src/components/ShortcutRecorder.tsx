import { useEffect, useState } from "react";
import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui";
import {
  DEFAULT_SEARCH_SHORTCUT,
  formatShortcut,
  setShortcutRecording,
  shortcutFromEvent,
} from "@/lib/searchShortcut";

export function ShortcutRecorder({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (shortcut: string) => void;
  disabled?: boolean;
}) {
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    setShortcutRecording(true);
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      if (
        event.key === "Backspace" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        onChange(DEFAULT_SEARCH_SHORTCUT);
        setRecording(false);
        return;
      }
      const shortcut = shortcutFromEvent(event);
      if (!shortcut) return;
      onChange(shortcut);
      setRecording(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      setShortcutRecording(false);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onChange, recording]);

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {recording ? (
        <span className="text-[10px] text-faint">
          Esc cancel · Backspace reset
        </span>
      ) : null}
      <Button
        variant={recording ? "primary" : "secondary"}
        size="sm"
        type="button"
        disabled={disabled}
        onClick={() => setRecording(true)}
        aria-label="Change search shortcut"
      >
        <Keyboard className="h-3.5 w-3.5" />
        {recording ? "Press keys…" : formatShortcut(value)}
      </Button>
    </div>
  );
}
