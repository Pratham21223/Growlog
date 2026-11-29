import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Download,
  FilePlus2,
  FileText,
  Folder,
  Lock,
  NotebookPen,
  Pin,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
} from "lucide-react";
import {
  archiveNote,
  createNote,
  deleteNote,
  downloadNoteMarkdown,
  listNotes,
  listScopes,
  moveNote,
  pinNote,
  readNote,
  readNoteImage,
  reconcileVault,
  saveAttachment,
  saveNote,
  type NoteSummary,
  type Scope,
} from "@/lib/api";
import { navigate, useHashRoute } from "@/lib/router";
import { isMobile } from "@/lib/platform";
import { useToast } from "@/lib/toast";
import { errorCode, errorMessage, cn } from "@/lib/utils";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  Spinner,
} from "@/components/ui";
import {
  WysiwygEditor,
  type WysiwygEditorHandle,
} from "@/components/WysiwygEditor";
import { ScopeSelect } from "@/components/ScopeSelect";
import { ScopeIcon } from "@/components/ScopeIcon";
import { SelectMenu } from "@/components/SelectMenu";
import { ContinueReadingPrompt } from "@/components/ContinueReadingPrompt";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read that file."));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read that file."));
        return;
      }
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function useNotePin() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  return useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) =>
      pinNote(id, pinned),
    onSuccess: (note) => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast(note.pinned ? "Note pinned." : "Note unpinned.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
}

function NoteRow({
  note,
  onOpen,
  onPin,
}: {
  note: NoteSummary;
  onOpen: () => void;
  onPin: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="group flex w-full cursor-pointer items-start gap-3 border-t border-line px-4 py-3 text-left transition first:border-t-0 hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
        <FileText className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-xs font-medium text-ink">{note.title}</span>
          {note.scopeName ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: note.scopeColor ?? "#2e7d4f" }}
              />
              {note.scopeName}
            </span>
          ) : null}
          {note.state === "archived" ? <Badge>Archived</Badge> : null}
          {note.state === "missing" ? <Badge tone="danger">Missing file</Badge> : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
          <span>Updated {formatTimestamp(note.updatedAt)}</span>
          {note.lastViewedAt ? (
            <>
              <span>·</span>
              <span>viewed {formatTimestamp(note.lastViewedAt)}</span>
            </>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onPin();
        }}
        aria-label={note.pinned ? `Unpin ${note.title}` : `Pin ${note.title}`}
        title={note.pinned ? "Unpin note" : "Pin note"}
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink",
          note.pinned
            ? "text-accent-strong opacity-100"
            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
        )}
      >
        <Pin
          className={cn("h-3.5 w-3.5", note.pinned && "fill-current")}
          strokeWidth={1.9}
        />
      </button>
    </div>
  );
}

function NoteGroup({
  title,
  notes,
  onOpen,
  onPin,
}: {
  title: string;
  notes: NoteSummary[];
  onOpen: (id: string) => void;
  onPin: (note: NoteSummary) => void;
}) {
  if (notes.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted">
          {notes.length}
        </span>
      </div>
      {notes.map((note) => (
        <NoteRow
          key={note.id}
          note={note}
          onOpen={() => onOpen(note.id)}
          onPin={() => onPin(note)}
        />
      ))}
    </section>
  );
}

function CreateNoteDialog({
  open,
  onClose,
  scopes,
  defaultScope,
}: {
  open: boolean;
  onClose: () => void;
  scopes: Scope[];
  defaultScope: string;
}) {
  const [title, setTitle] = useState("");
  const [scopeId, setScopeId] = useState(defaultScope);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setScopeId(defaultScope === "all" || defaultScope === "unscoped" ? "" : defaultScope);
    setError(null);
  }, [defaultScope, open]);

  const mutation = useMutation({
    mutationFn: () => createNote({ title, scopeId: scopeId || null }),
    onSuccess: (note) => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      pushToast("Note created.", "success");
      onClose();
      navigate("vault", { note: note.id });
    },
    onError: (cause) => setError(errorMessage(cause)),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New note"
      description="A real Markdown file is created in your vault immediately."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="new-note-form"
            loading={mutation.isPending}
          >
            Create note
          </Button>
        </>
      }
    >
      <form
        id="new-note-form"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) {
            setError("Title is required.");
            return;
          }
          mutation.mutate();
        }}
      >
        <Field label="Title">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Convex Hull Trick"
            maxLength={200}
            autoFocus
            required
          />
        </Field>
        <Field label="Scope">
          <ScopeSelect
            scopes={scopes}
            value={scopeId}
            onChange={setScopeId}
            ariaLabel="Note scope"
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

function VaultListPage() {
  const { query } = useHashRoute();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState(query.get("scope") ?? "all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const reconciled = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (reconciled.current) return;
    reconciled.current = true;
    void reconcileVault()
      .then((count) => {
        if (count > 0) {
          setSyncMessage(`${count} note file(s) synchronized from disk.`);
          void queryClient.invalidateQueries({ queryKey: ["notes"] });
        }
      })
      .catch((cause) => setSyncMessage(errorMessage(cause)));
  }, [queryClient]);

  const scopesQuery = useQuery({ queryKey: ["scopes"], queryFn: listScopes });
  const notesQuery = useQuery({
    queryKey: [
      "notes",
      "list",
      debouncedSearch,
      scopeFilter,
      includeArchived,
    ],
    queryFn: () =>
      listNotes({
        search: debouncedSearch || undefined,
        scopeId:
          scopeFilter === "all" || scopeFilter === "unscoped"
            ? null
            : scopeFilter,
        includeArchived,
      }),
  });

  const notes = notesQuery.data ?? [];
  const filteredNotes = useMemo(() => {
    if (scopeFilter === "unscoped") return notes.filter((note) => !note.scopeId);
    return notes;
  }, [notes, scopeFilter]);

  const pinnedNotes = useMemo(
    () => filteredNotes.filter((note) => note.pinned).slice(0, 4),
    [filteredNotes],
  );
  const recentlyViewed = useMemo(
    () =>
      [...filteredNotes]
        .sort((a, b) =>
          (b.lastViewedAt ?? b.updatedAt).localeCompare(
            a.lastViewedAt ?? a.updatedAt,
          ),
        )
        .slice(0, 4),
    [filteredNotes],
  );
  const grouped = useMemo(() => {
    const groups = new Map<string, NoteSummary[]>();
    for (const note of filteredNotes) {
      const key = note.scopeName ?? "Unscoped";
      const list = groups.get(key) ?? [];
      list.push(note);
      groups.set(key, list);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [filteredNotes]);

  const pinMutation = useNotePin();
  const openNote = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ["notes"] });
    navigate("vault", { note: id });
  };
  const pin = (note: NoteSummary) =>
    pinMutation.mutate({ id: note.id, pinned: !note.pinned });
  const scopes = scopesQuery.data ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            Vault
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
            What you learn, kept close
          </h1>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <FilePlus2 className="h-4 w-4" />
          New note
        </Button>
      </header>

      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search titles and note content…"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <SelectMenu
            value={scopeFilter}
            onChange={setScopeFilter}
            ariaLabel="Filter by scope"
            className="w-[160px]"
            options={[
              { value: "all", label: "All scopes" },
              { value: "unscoped", label: "Unscoped" },
              ...scopes.map((scope) => ({
                value: scope.id,
                label: scope.name,
              })),
            ]}
          />
          <button
            type="button"
            onClick={() => setIncludeArchived((value) => !value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition",
              includeArchived
                ? "border-accent/40 bg-accent-soft text-accent-strong"
                : "border-line bg-canvas text-muted hover:text-ink",
            )}
          >
            <Archive className="h-3.5 w-3.5" />
            Archived
          </button>
        </div>
      </div>

      {syncMessage ? (
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-[11px] text-muted">
          <RefreshCw className="h-3.5 w-3.5 text-accent" />
          {syncMessage}
        </div>
      ) : null}

      {notesQuery.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading notes…" />
        </div>
      ) : notesQuery.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {errorMessage(notesQuery.error)}
        </div>
      ) : filteredNotes.length === 0 ? (
        <EmptyState
          icon={<NotebookPen className="h-4 w-4" />}
          title={search ? "No matching notes" : "Your vault is waiting"}
          body={
            search
              ? "Try a different word, or clear the search to browse everything."
              : "Capture a small concept with quick capture, or create a note here. Every note is a plain .md file."
          }
          action={
            !search ? (
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <FilePlus2 className="h-4 w-4" />
                Create a note
              </Button>
            ) : undefined
          }
        />
      ) : !debouncedSearch ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <PinnedNotes notes={pinnedNotes} onOpen={openNote} onPin={pin} />
            <NoteGroup
              title="Recently viewed"
              notes={recentlyViewed}
              onOpen={openNote}
              onPin={pin}
            />
          </div>
          <div className="flex flex-col gap-3">
            {grouped.map(([group, groupNotes]) => (
              <NoteGroup
                key={group}
                title={group}
                notes={groupNotes}
                onOpen={openNote}
                onPin={pin}
              />
            ))}
          </div>
        </>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <h2 className="text-[13px] font-semibold text-ink">
              Results for “{debouncedSearch}”
            </h2>
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted">
              {filteredNotes.length}
            </span>
          </div>
          {filteredNotes.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              onOpen={() => openNote(note.id)}
              onPin={() => pin(note)}
            />
          ))}
        </section>
      )}

      <p className="text-center text-[11px] text-faint">
        {filteredNotes.length} notes
      </p>

      <CreateNoteDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        scopes={scopes}
        defaultScope={scopeFilter}
      />
    </div>
  );
}

function NoteEditorPage({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [modifiedAt, setModifiedAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const loadedBodyRef = useRef("");
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(true);
  const [continueReading, setContinueReading] = useState<{
    top: number;
    heading: string;
  } | null>(null);
  const editorRef = useRef<WysiwygEditorHandle>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollSaveTimerRef = useRef<number | null>(null);
  const suppressScrollSaveRef = useRef(false);
  const userScrolledRef = useRef(false);
  const latestRef = useRef({ title: "", body: "", modifiedAt, dirty, saving });
  const dirtyRef = useRef(dirty);
  const currentNoteIdRef = useRef(id);
  const loadedNoteIdRef = useRef<string | null>(null);
  const saveRef = useRef<(force?: boolean, silent?: boolean) => void>(() => {});

  const detailQuery = useQuery({
    queryKey: ["notes", "detail", id],
    queryFn: () => readNote(id),
  });
  const scopesQuery = useQuery({ queryKey: ["scopes"], queryFn: listScopes });
  const pinMutation = useNotePin();

  const downloadMutation = useMutation({
    mutationFn: () => downloadNoteMarkdown({ title, body }),
    onSuccess: (path) => pushToast(`Markdown saved to ${path}`, "success"),
    onError: (cause) => setError(errorMessage(cause)),
  });

  useEffect(() => {
    setEditing(true);
  }, [id]);

  useEffect(() => {
    localStorage.setItem("growlog-last-note", id);
  }, [id]);

  // Notes open at the top. If a previous position exists, offer to continue
  // instead of silently jumping down the page.
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;

    const key = `growlog-note-scroll:${id}`;
    const raw = localStorage.getItem(key);
    let saved: { top: number; heading: string } | null = null;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed === "number") {
          saved = { top: parsed, heading: "" };
        } else if (
          parsed &&
          typeof parsed === "object" &&
          typeof (parsed as { top?: unknown }).top === "number"
        ) {
          const value = parsed as { top: number; heading?: unknown };
          saved = {
            top: value.top,
            heading: typeof value.heading === "string" ? value.heading : "",
          };
        }
      } catch {
        const numeric = Number(raw);
        if (Number.isFinite(numeric)) saved = { top: numeric, heading: "" };
      }
    }

    setContinueReading(saved && saved.top > 24 ? saved : null);
    suppressScrollSaveRef.current = true;
    userScrolledRef.current = false;
    scroll.scrollTop = 0;
    const releaseTimer = window.setTimeout(() => {
      scroll.scrollTop = 0;
      suppressScrollSaveRef.current = false;
    }, 160);

    const headingAt = (top: number) => {
      const scrollRect = scroll.getBoundingClientRect();
      let heading = "";
      scroll
        .querySelectorAll<HTMLElement>(
          ".ProseMirror h1, .ProseMirror h2, .ProseMirror h3",
        )
        .forEach((element) => {
          const elementTop =
            element.getBoundingClientRect().top -
            scrollRect.top +
            scroll.scrollTop;
          if (elementTop <= top + 96) {
            heading = element.textContent?.trim() || heading;
          }
        });
      return heading;
    };

    const onScroll = () => {
      if (suppressScrollSaveRef.current) return;
      userScrolledRef.current = true;
      if (scroll.scrollTop > 40) {
        setContinueReading((current) => (current ? null : current));
      }
      if (scrollSaveTimerRef.current) {
        window.clearTimeout(scrollSaveTimerRef.current);
      }
      scrollSaveTimerRef.current = window.setTimeout(() => {
        const top = Math.round(scroll.scrollTop);
        if (top <= 24) {
          localStorage.removeItem(key);
          return;
        }
        localStorage.setItem(
          key,
          JSON.stringify({ top, heading: headingAt(top) }),
        );
      }, 140);
    };
    scroll.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.clearTimeout(releaseTimer);
      if (scrollSaveTimerRef.current) {
        window.clearTimeout(scrollSaveTimerRef.current);
      }
      scroll.removeEventListener("scroll", onScroll);
      if (userScrolledRef.current && !suppressScrollSaveRef.current) {
        const top = Math.round(scroll.scrollTop);
        if (top > 24) {
          localStorage.setItem(
            key,
            JSON.stringify({ top, heading: headingAt(top) }),
          );
        } else {
          localStorage.removeItem(key);
        }
      }
    };
  }, [id]);

  const continueReadingAt = () => {
    const scroll = scrollRef.current;
    if (!scroll || !continueReading) return;
    const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    suppressScrollSaveRef.current = true;
    scroll.scrollTo({
      top: Math.min(continueReading.top, max),
      behavior: "smooth",
    });
    setContinueReading(null);
    window.setTimeout(() => {
      suppressScrollSaveRef.current = false;
    }, 350);
  };

  const startOverReading = () => {
    const scroll = scrollRef.current;
    localStorage.removeItem(`growlog-note-scroll:${id}`);
    suppressScrollSaveRef.current = true;
    scroll?.scrollTo({ top: 0, behavior: "auto" });
    setContinueReading(null);
    window.setTimeout(() => {
      suppressScrollSaveRef.current = false;
    }, 120);
  };

  useEffect(() => {
    const detail = detailQuery.data;
    if (!detail || detail.note.id !== id) return;
    // Never re-seed an editor that is already open and being edited. Query
    // refetches and save responses can normalize Markdown; recreating the
    // editor for those would drop the caret.
    if (loadedNoteIdRef.current === id && editing) return;
    if (dirtyRef.current && loadedNoteIdRef.current === id) return;
    const sameContent =
      detail.body === latestRef.current.body &&
      detail.note.title === latestRef.current.title;
    setTitle(detail.note.title);
    setBody(detail.body);
    setModifiedAt(detail.fileModifiedAt);
    loadedBodyRef.current = detail.body;
    loadedNoteIdRef.current = id;
    if (!sameContent) setEditorKey((value) => value + 1);
    setSaving(false);
    setDirty(false);
    setError(null);
    setConflict(false);
  }, [detailQuery.data, id]);

  const saveMutation = useMutation({
    mutationFn: (input: {
      noteId: string;
      force: boolean;
      silent: boolean;
      title: string;
      body: string;
      expectedModifiedAt: number | null;
    }) =>
      saveNote({
        id: input.noteId,
        title: input.title,
        body: input.body,
        expectedModifiedAt: input.expectedModifiedAt,
        force: input.force,
      }),
    onSuccess: (detail, input) => {
      queryClient.setQueryData(["notes", "detail", input.noteId], detail);
      void queryClient.invalidateQueries({ queryKey: ["notes", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      if (input.noteId !== currentNoteIdRef.current) return;

      const stillCurrent =
        latestRef.current.title === input.title &&
        latestRef.current.body === input.body;
      setModifiedAt(detail.fileModifiedAt);
      loadedBodyRef.current = detail.body;
      setConflict(false);
      setError(null);
      setSaving(false);
      if (stillCurrent) {
        setTitle(detail.note.title);
        setBody(detail.body);
        setDirty(false);
      }
      if (!input.silent) pushToast("Note saved.", "success");
    },
    onError: (cause, input) => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      if (input.noteId !== currentNoteIdRef.current) return;
      setSaving(false);
      if (errorCode(cause) === "conflict") {
        setConflict(true);
      } else {
        setError(errorMessage(cause));
      }
    },
  });

  const save = (force = false, silent = false) => {
    if (saving) return;
    if (!title.trim()) {
      if (!silent) setError("A note needs a title.");
      return;
    }
    setSaving(true);
    setError(null);
    saveMutation.mutate({
      noteId: id,
      force,
      silent,
      title,
      body,
      expectedModifiedAt: modifiedAt,
    });
  };
  saveRef.current = save;
  latestRef.current = { title, body, modifiedAt, dirty, saving };
  dirtyRef.current = dirty;
  currentNoteIdRef.current = id;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [body, modifiedAt, saving, title]);

  // Short debounce plus a periodic flush: fast typing should not leave edits
  // unsaved for long, even while the debounce keeps being reset.
  useEffect(() => {
    if (detailQuery.data?.note.id !== id) return;
    if (!dirty || saving || conflict || error || !title.trim()) return;
    const timer = window.setTimeout(() => saveRef.current(false, true), 400);
    const interval = window.setInterval(() => {
      const snapshot = latestRef.current;
      if (snapshot.dirty && !snapshot.saving) {
        saveRef.current(false, true);
      }
    }, 1200);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [body, conflict, detailQuery.data, dirty, error, id, saving, title]);

  // Flush the last edits when leaving the note, even if the debounce has not
  // elapsed yet. The request survives the component unmount.
  useEffect(() => {
    return () => {
      const snapshot = latestRef.current;
      if (!snapshot.dirty || snapshot.saving || !snapshot.title.trim()) return;
      void saveNote({
        id,
        title: snapshot.title,
        body: snapshot.body,
        expectedModifiedAt: snapshot.modifiedAt,
        force: false,
      })
        .then((detail) => {
          queryClient.setQueryData(["notes", "detail", id], detail);
          void queryClient.invalidateQueries({ queryKey: ["notes", "list"] });
          void queryClient.invalidateQueries({ queryKey: ["today"] });
        })
        .catch((cause) => {
          pushToast(
            errorCode(cause) === "conflict"
              ? "This note changed on disk before it could be saved."
              : errorMessage(cause),
            "error",
          );
        });
    };
  }, [id, pushToast, queryClient]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!latestRef.current.dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const reload = async () => {
    const result = await detailQuery.refetch();
    if (result.data) {
      setTitle(result.data.note.title);
      setBody(result.data.body);
      setModifiedAt(result.data.fileModifiedAt);
      loadedBodyRef.current = result.data.body;
      setEditorKey((value) => value + 1);
      setDirty(false);
      setConflict(false);
      setError(null);
    } else if (result.error) {
      setError(errorMessage(result.error));
    }
  };

  const moveMutation = useMutation({
    mutationFn: (scopeId: string | null) => moveNote(id, scopeId),
    onSuccess: (detail) => {
      queryClient.setQueryData(["notes", "detail", id], detail);
      setTitle(detail.note.title);
      setBody(detail.body);
      setModifiedAt(detail.fileModifiedAt);
      loadedBodyRef.current = detail.body;
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast("Note moved.", "success");
    },
    onError: (cause) => setError(errorMessage(cause)),
  });

  const archiveMutation = useMutation({
    mutationFn: (archived: boolean) => archiveNote(id, archived),
    onSuccess: (note) => {
      queryClient.setQueryData(["notes", "detail", id], (current: typeof detailQuery.data) =>
        current ? { ...current, note } : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast(note.state === "archived" ? "Note archived." : "Note restored.", "success");
    },
    onError: (cause) => setError(errorMessage(cause)),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteNote(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      localStorage.removeItem("growlog-last-note");
      pushToast("Note moved to the vault trash.", "success");
      navigate("vault");
    },
    onError: (cause) => setError(errorMessage(cause)),
  });

  const uploadImage = async (file: File) => {
    const attachment = await saveAttachment({
      noteId: id,
      fileName: file.name || "image",
      mimeType: file.type || "application/octet-stream",
      dataBase64: await fileToBase64(file),
    });
    return `../${attachment.filePath}`;
  };

  const resolveImage = async (source: string) => {
    if (
      source.startsWith("http://") ||
      source.startsWith("https://") ||
      source.startsWith("data:") ||
      source.startsWith("blob:")
    ) {
      return source;
    }
    return readNoteImage(id, source);
  };

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto w-full max-w-[1000px] px-6 py-8">
        <Spinner label="Opening note…" />
      </div>
    );
  }
  if (detailQuery.error || !detailQuery.data) {
    return (
      <div className="mx-auto flex w-full max-w-[800px] flex-col gap-4 px-6 py-8">
        <Button variant="ghost" onClick={() => navigate("vault")}>
          <ArrowLeft className="h-4 w-4" /> Back to vault
        </Button>
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {errorMessage(detailQuery.error ?? "Note not found.")}
        </div>
      </div>
    );
  }

  const note = detailQuery.data.note;
  const scopes = scopesQuery.data ?? [];
  const activeScope = scopes.find((scope) => scope.id === note.scopeId);
  const missing = detailQuery.data.missing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line/70 bg-canvas">
        <div className="mx-auto flex w-full max-w-[920px] items-center justify-between gap-3 px-6 py-3 lg:px-8">
          <button
            type="button"
            onClick={() => navigate("vault")}
            className="group -ml-1.5 inline-flex w-fit items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
            Vault
          </button>
          <div className="flex items-center gap-1.5">
            {!isMobile ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => downloadMutation.mutate()}
                loading={downloadMutation.isPending}
                aria-label="Download note as Markdown"
                title="Download note as Markdown"
                className="h-8 w-8 px-0"
              >
                <Download className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                pinMutation.mutate({ id, pinned: !note.pinned })
              }
              loading={pinMutation.isPending}
              aria-label={note.pinned ? "Unpin note" : "Pin note"}
              title={note.pinned ? "Unpin note" : "Pin note"}
              className="h-8 w-8 px-0"
            >
              <Pin
                className={cn(
                  "h-3.5 w-3.5",
                  note.pinned && "fill-current text-accent-strong",
                )}
              />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteOpen(true)}
              aria-label="Move note to trash"
              title="Move note to trash"
              className="h-8 w-8 px-0 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-line" />
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (editing) save(false, true);
                setEditing((value) => !value);
              }}
              aria-label={editing ? "Lock note" : "Unlock note"}
              title={editing ? "Lock note" : "Unlock note"}
              className="h-8 w-8 px-0"
            >
              {editing ? (
                <Unlock className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[920px] flex-col px-6 pb-20 pt-4 lg:px-8 lg:pt-5">
          {conflict ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
              <AlertTriangle className="h-4 w-4" />
              This file changed on disk. Reload it, or overwrite it deliberately.
              <Button variant="secondary" size="sm" onClick={() => void reload()}>
                Reload
              </Button>
              <Button variant="danger" size="sm" onClick={() => save(true)}>
                Overwrite
              </Button>
            </div>
          ) : null}

          {missing ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
              <AlertTriangle className="h-4 w-4" />
              The Markdown file is missing from the vault. The metadata is
              preserved so the file can be restored externally.
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteOpen(true)}
              >
                Remove record
              </Button>
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
              {error}
            </div>
          ) : null}

          {continueReading ? (
            <div className="mb-4">
              <ContinueReadingPrompt
                noteTitle={title}
                section={continueReading.heading}
                onContinue={continueReadingAt}
                onStartOver={startOverReading}
                onDismiss={startOverReading}
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <input
                      value={title}
                      onChange={(event) => {
                        setTitle(event.target.value);
                        setDirty(true);
                        setError(null);
                      }}
                      maxLength={200}
                      aria-label="Note title"
                      className="w-full border-0 bg-transparent text-[36px] font-semibold leading-[1.12] tracking-[-0.035em] text-ink outline-none placeholder:text-faint sm:text-[40px]"
                      placeholder="Note title"
                    />
                  ) : (
                    <h1 className="text-[36px] font-semibold leading-[1.12] tracking-[-0.035em] text-ink sm:text-[40px]">
                      {title.trim() || "Untitled note"}
                    </h1>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                    <span>Updated {formatTimestamp(note.updatedAt)}</span>
                    {note.state === "archived" ? (
                      <>
                        <span aria-hidden="true" className="text-line-strong">
                          ·
                        </span>
                        <Badge>Archived</Badge>
                        <button
                          type="button"
                          onClick={() => archiveMutation.mutate(false)}
                          disabled={archiveMutation.isPending}
                          className="rounded-full border border-line px-2 py-0.5 text-[10px] font-medium text-muted transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                        >
                          Restore
                        </button>
                      </>
                    ) : null}
                    {missing ? <Badge tone="danger">File missing</Badge> : null}
                  </div>
                </div>
                {editing ? (
                  <ScopeSelect
                    scopes={scopes}
                    value={note.scopeId ?? ""}
                    onChange={(scopeId) => {
                      if (dirty) {
                        pushToast("Save the note before moving it.", "error");
                        return;
                      }
                      moveMutation.mutate(scopeId || null);
                    }}
                    disabled={dirty || moveMutation.isPending}
                    ariaLabel="Note scope"
                    className="mt-1 w-[176px] shrink-0"
                  />
                ) : (
                  <span className="mt-1 inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 text-[11px] font-medium text-muted">
                    {activeScope ? (
                      <ScopeIcon
                        icon={activeScope.icon}
                        color={activeScope.color}
                        size="sm"
                        className="h-5 w-5 rounded-md"
                      />
                    ) : (
                      <Folder className="h-3.5 w-3.5 text-faint" />
                    )}
                    {activeScope?.name ?? "Default"}
                  </span>
                )}
          </div>

          <hr className="mt-5 border-0 border-t border-line/70" />

          <div className="mt-6">
            <WysiwygEditor
                ref={editorRef}
                defaultValue={body}
                resetKey={`${id}-${editorKey}`}
                readOnly={!editing}
                className="vault-note-editor"
                onChange={(markdown) => {
                  setBody(markdown);
                  if (markdown !== loadedBodyRef.current) {
                    setDirty(true);
                    setError(null);
                  }
                }}
                placeholder="Press / to insert blocks"
                onUploadImage={missing ? undefined : uploadImage}
                resolveImage={missing ? undefined : resolveImage}
                onUploadError={(message) => {
                  setError(message);
                  pushToast(message, "error");
                }}
            />
          </div>
        </div>
    </div>

    <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Move note to trash?"
        description="The Markdown file and its attachments are moved to vault/.trash. Nothing is permanently deleted."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Move to trash
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted">
          Prefer archiving if you may need the note later. Trash files remain
          recoverable through the filesystem.
        </p>
      </Dialog>
    </div>
  );
}

export function PinnedNotes({
  notes,
  onOpen,
  onPin,
}: {
  notes: NoteSummary[];
  onOpen: (id: string) => void;
  onPin: (note: NoteSummary) => void;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2">
          <Pin className="h-3.5 w-3.5 text-accent-strong" />
          <h2 className="text-[13px] font-semibold text-ink">Pinned</h2>
        </div>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted">
          {notes.length}
        </span>
      </div>
      {notes.length > 0 ? (
        notes.map((note) => (
          <NoteRow
            key={note.id}
            note={note}
            onOpen={() => onOpen(note.id)}
            onPin={() => onPin(note)}
          />
        ))
      ) : (
        <div className="border-t border-line px-4 py-4 text-[11px] text-faint">
          Pin a note to keep it here.
        </div>
      )}
    </section>
  );
}

let vaultResumeHandled = false;

export function VaultPage() {
  const { query } = useHashRoute();
  const noteId = query.get("note");

  useEffect(() => {
    if (vaultResumeHandled) return;
    vaultResumeHandled = true;
    if (noteId || query.get("scope")) return;
    const lastNote = localStorage.getItem("growlog-last-note");
    if (lastNote) navigate("vault", { note: lastNote });
  }, [noteId, query]);

  return noteId ? <NoteEditorPage id={noteId} /> : <VaultListPage />;
}
