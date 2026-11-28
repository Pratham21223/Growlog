import { useState } from "react";
import { ArrowRight } from "lucide-react";

export function NamePrompt({
  open,
  onSave,
}: {
  open: boolean;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState("");

  if (!open) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed) onSave(trimmed);
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-canvas/80 px-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-7 shadow-[0_40px_120px_-40px_rgba(0,0,0,0.65)]">
        <img
          src="/growlog-icon.png"
          alt=""
          className="h-11 w-11 rounded-2xl shadow-sm"
        />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">
          Welcome to Growlog
        </h1>
        <p className="mt-1 text-sm leading-6 text-muted">
          A quieter place to plan your days and keep what you learn. What should
          I call you?
        </p>

        <form onSubmit={submit} className="mt-6">
          <label
            htmlFor="user-name"
            className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint"
          >
            Your name
          </label>
          <input
            id="user-name"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            placeholder="Your name"
            className="mt-2 w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent/60 focus:bg-surface"
          />
          <button
            type="submit"
            disabled={!name.trim()}
            className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-button px-4 py-2.5 text-sm font-semibold text-button-ink transition hover:bg-button-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Continue
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
