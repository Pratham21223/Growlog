import { useEffect, useState } from "react";
import { Lightbulb, RefreshCw } from "lucide-react";

const TIPS = [
  "Pair your devices on the same Wi-Fi.",
  "Press Ctrl+Alt+N for quick notes.",
  "Scan a folder of Markdown files into a scope.",
];

const STORAGE_KEY = "growlog-tip-index";

function initialTip() {
  const stored = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isInteger(stored) && stored >= 0 && stored < TIPS.length
    ? stored
    : Math.floor(Math.random() * TIPS.length);
}

export function RotatingTip() {
  const [index, setIndex] = useState(initialTip);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, String(index));
  }, [index]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % TIPS.length);
    }, 9_000);
    return () => window.clearInterval(timer);
  }, []);

  const next = () => setIndex((current) => (current + 1) % TIPS.length);

  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs">
      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-accent-strong">
        <Lightbulb className="h-3.5 w-3.5" />
        Tip
      </span>
      <span
        key={index}
        className="animate-rise min-w-0 flex-1 truncate text-muted"
        title={TIPS[index]}
      >
        {TIPS[index]}
      </span>
      <button
        type="button"
        onClick={next}
        aria-label="Next tip"
        title="Next tip"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint transition hover:bg-surface-2 hover:text-ink"
      >
        <RefreshCw className="h-3 w-3" />
      </button>
    </div>
  );
}
