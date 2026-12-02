import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@/styles/globals.css";
import { StrictMode, Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  ChevronDown,
  Folder,
  LoaderCircle,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  captureNote,
  hideCaptureWindow,
  listScopes,
  type Scope,
} from "@/lib/api";
import type { WysiwygEditorHandle } from "@/components/WysiwygEditor";

const WysiwygEditor = lazy(() =>
  import("@/components/WysiwygEditor").then((module) => ({
    default: module.WysiwygEditor,
  })),
);
import { ScopeIcon } from "@/components/ScopeIcon";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ThemeProvider } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { initFontScale } from "@/lib/appearance";

initFontScale();

const DRAFT_KEY = "growlog-capture-note-draft";

interface Draft {
  title: string;
  scopeId: string;
  body: string;
}

function loadDraft(): Partial<Draft> {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Draft>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function QuickNote() {
  const draft = useRef(loadDraft()).current;
  const [title, setTitle] = useState(draft.title ?? "");
  const [scopeId, setScopeId] = useState(draft.scopeId ?? "");
  const [body, setBody] = useState(draft.body ?? "");
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<WysiwygEditorHandle>(null);
  const scopeMenuRef = useRef<HTMLDivElement>(null);
  const appWindow = getCurrentWindow();

  useEffect(() => {
  }, [appWindow]);

  const loadScopes = useCallback(async () => {
    try {
      const loaded = await listScopes();
      setScopes(loaded);
      setScopeId((current) =>
        current && !loaded.some((scope) => scope.id === current) ? "" : current,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ title, scopeId, body } satisfies Draft),
    );
  }, [body, scopeId, title]);

  useEffect(() => {
    if (!scopeOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!scopeMenuRef.current?.contains(event.target as Node)) {
        setScopeOpen(false);
      }
    };
    window.addEventListener("pointerdown", closeOnOutside, true);
    return () => window.removeEventListener("pointerdown", closeOnOutside, true);
  }, [scopeOpen]);

  useEffect(() => {
    void loadScopes();
    titleRef.current?.focus();
    const unlisten = listen("capture:opened", () => {
      setSaved(false);
      setError(null);
      setSaving(false);
      setScopeOpen(false);
      void loadScopes();
      window.setTimeout(() => titleRef.current?.focus(), 20);
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (scopeOpen) {
          setScopeOpen(false);
          return;
        }
        void hideCaptureWindow();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        const form = document.getElementById(
          "quick-note-form",
        ) as HTMLFormElement | null;
        form?.requestSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      void unlisten.then((dispose) => dispose());
    };
  }, [loadScopes, scopeOpen]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError("Give the note a title first.");
      titleRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await captureNote({
        title: title.trim(),
        scopeId: scopeId || null,
        body,
      });
      localStorage.removeItem(DRAFT_KEY);
      setTitle("");
      setBody("");
      setScopeOpen(false);
      setEditorKey((value) => value + 1);
      setSaved(true);
      // Hide immediately; the saved state remains only as a fallback if the
      // native hide call fails.
      void hideCaptureWindow();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSaving(false);
    }
  };

  const activeScope = scopes.find((scope) => scope.id === scopeId);

  if (saved) {
    return (
      <div className="flex h-full items-center justify-center overflow-hidden rounded-2xl border border-line/60 bg-canvas/95 text-ink backdrop-blur-sm">
        <div className="flex flex-col items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-button text-button-ink shadow-[0_10px_30px_-10px_var(--growlog-button)]">
            <Check className="h-6 w-6" strokeWidth={2.5} />
          </span>
          <div className="text-sm font-semibold">Saved to your vault</div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-line/60 bg-canvas/95 text-ink backdrop-blur-sm">
      <header
        data-tauri-drag-region
        className="flex h-12 shrink-0 items-center justify-between border-b border-line/80 px-5"
      >
        <div className="flex items-center gap-2.5" data-tauri-drag-region>
          <img
            src="/growlog-icon.png"
            alt=""
            className="h-6 w-6 rounded-md"
          />
          <span className="text-[12px] font-semibold tracking-tight text-muted">
            Quick note
          </span>
        </div>
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <span className="hidden items-center gap-1 rounded-md border border-line bg-surface/60 px-1.5 py-0.5 text-[10px] text-faint sm:flex">
            Esc
          </span>
          <button
            type="button"
            onClick={() => void hideCaptureWindow()}
            aria-label="Close quick note"
            className="flex h-7 w-7 items-center justify-center rounded-md text-faint transition hover:bg-surface-2 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      <form
        id="quick-note-form"
        onSubmit={save}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="mx-auto flex min-h-0 w-full max-w-[780px] flex-1 flex-col px-10 pt-8">
          <div className="flex items-center gap-3">
            <input
              ref={titleRef}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault();
                  editorRef.current?.focus();
                }
              }}
              placeholder="Untitled note"
              maxLength={200}
              className="min-w-0 flex-1 border-0 bg-transparent text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink outline-none placeholder:text-faint/80"
            />

            <div className="relative shrink-0" ref={scopeMenuRef}>
              <button
                type="button"
                onClick={() => setScopeOpen((open) => !open)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setScopeOpen(true);
                  }
                }}
                aria-haspopup="listbox"
                aria-expanded={scopeOpen}
                className={cn(
                  "flex h-8 items-center gap-2 rounded-full border border-line bg-surface pl-2 pr-2.5 text-[11px] font-medium text-muted transition hover:border-line-strong hover:text-ink",
                  scopeOpen && "border-accent/40 text-ink",
                )}
              >
                {activeScope ? (
                  <ScopeIcon
                    icon={activeScope.icon}
                    color={activeScope.color}
                    size="sm"
                    className="h-5 w-5 rounded-md"
                  />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-surface-2 text-faint">
                    <Folder className="h-3 w-3" />
                  </span>
                )}
                <span className="max-w-[160px] truncate">
                  {activeScope?.name ?? "Default"}
                </span>
                <ChevronDown
                  className={cn(
                    "h-3 w-3 text-faint transition-transform",
                    scopeOpen && "rotate-180",
                  )}
                />
              </button>

              {scopeOpen ? (
                <div
                  role="listbox"
                  aria-label="Scope"
                  className="absolute right-0 top-[calc(100%+8px)] z-50 max-h-[280px] w-64 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.55)]"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={!scopeId}
                    onClick={() => {
                      setScopeId("");
                      setError(null);
                      setScopeOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12px] transition hover:bg-surface-2",
                      scopeId ? "text-muted" : "text-ink",
                    )}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-dashed border-line-strong text-faint">
                      <Folder className="h-3 w-3" />
                    </span>
                    <span className="flex-1">Default</span>
                    {!scopeId ? (
                      <Check className="h-3.5 w-3.5 text-accent-strong" />
                    ) : null}
                  </button>

                  {scopes.map((scope) => (
                    <button
                      key={scope.id}
                      type="button"
                      role="option"
                      aria-selected={scopeId === scope.id}
                      onClick={() => {
                        setScopeId(scope.id);
                        setError(null);
                        setScopeOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12px] transition hover:bg-surface-2",
                        scopeId === scope.id ? "text-ink" : "text-muted",
                      )}
                    >
                      <ScopeIcon
                        icon={scope.icon}
                        color={scope.color}
                        size="sm"
                        className="h-6 w-6 rounded-md"
                      />
                      <span className="min-w-0 flex-1 truncate">{scope.name}</span>
                      {scopeId === scope.id ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-accent-strong" />
                      ) : null}
                    </button>
                  ))}

                  {scopes.length === 0 ? (
                    <p className="px-3 py-2 text-[11px] text-faint">
                      No scopes yet.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="quick-note-editor mt-4 min-h-0 flex-1 overflow-y-auto border-t border-line/60 pb-6 pt-5">
            <Suspense fallback={<div className="py-8 text-sm text-faint">Loading editor…</div>}>
              <WysiwygEditor
                ref={editorRef}
                defaultValue={body}
                resetKey={`capture-${editorKey}`}
                onChange={(markdown) => {
                  setBody(markdown);
                  setError(null);
                }}
                placeholder="Press / to insert blocks"
              />
            </Suspense>
          </div>
        </div>

        {error ? (
          <div className="mx-5 mb-2 rounded-lg border border-danger/25 bg-danger/5 px-3 py-2 text-[11px] text-danger">
            {error}
          </div>
        ) : null}

        <footer className="flex shrink-0 items-center justify-between border-t border-line/80 px-5 py-3">
          <span className="text-[10px] text-faint">Ctrl + Enter to save</span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-button px-3.5 py-2 text-[12px] font-semibold text-button-ink transition hover:bg-button-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Save note
          </button>
        </footer>
      </form>
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary>
      <ThemeProvider>
        <QuickNote />
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>,
);
