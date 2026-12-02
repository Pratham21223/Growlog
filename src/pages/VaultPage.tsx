import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  CheckSquare,
  Download,
  FilePlus2,
  FileText,
  Lock,
  NotebookPen,
  Pin,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  Upload,
} from "lucide-react";
import {
  archiveNote,
  archiveScope,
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
import { convertFileSrc } from "@tauri-apps/api/core";
import { useToast } from "@/lib/toast";
import { errorCode, errorMessage, cn } from "@/lib/utils";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Input,
  Spinner,
} from "@/components/ui";
import { lazy, Suspense } from "react";
import type { WysiwygEditorHandle } from "@/components/WysiwygEditor";

const WysiwygEditor = lazy(() =>
  import("@/components/WysiwygEditor").then((module) => ({
    default: module.WysiwygEditor,
  })),
);
import { ScopeSelect } from "@/components/ScopeSelect";
import { SelectMenu } from "@/components/SelectMenu";
import { SearchSnippet } from "@/components/SearchSnippet";
import { ImportNotesDialog } from "@/components/ImportNotesDialog";
import { NoteFind } from "@/components/NoteFind";
import { ArchiveScopeDialog } from "@/components/ScopeDialogs";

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

const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  "image/apng": "apng",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/jpeg": "jpg",
  "image/jxl": "jxl",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/tiff": "tiff",
  "image/vnd.microsoft.icon": "ico",
  "image/webp": "webp",
  "image/x-icon": "ico",
  "image/x-ms-bmp": "bmp",
};

function imageExtensionForMime(type: string) {
  const normalized = type.split(";")[0]?.trim().toLowerCase() ?? "";
  const known = IMAGE_EXTENSION_BY_MIME[normalized];
  if (known) return known;
  const subtype = normalized.split("/")[1] ?? "png";
  return subtype.split("+")[0]?.replace(/[^a-z0-9]/gi, "") || "png";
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
  onDelete,
  selectable = false,
  selected = false,
  onSelect,
}: {
  note: NoteSummary;
  onOpen: () => void;
  onPin: () => void;
  onDelete?: () => void;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={selectable ? onSelect : onOpen}
      aria-selected={selectable ? selected : undefined}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (selectable) onSelect?.();
          else onOpen();
        }
      }}
      className="group flex w-full cursor-pointer items-start gap-3 border-t border-line px-4 py-3 text-left transition first:border-t-0 hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
    >
      {selectable ? (
        <span
          className={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition",
            selected
              ? "border-transparent bg-button text-button-ink"
              : "border-line-strong bg-canvas text-transparent",
          )}
          aria-hidden="true"
        >
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      ) : (
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
          <FileText className="h-3.5 w-3.5" />
        </span>
      )}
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
        <div className="mt-0.5 text-[10px] text-faint">
          <span>
            {note.lastViewedAt
              ? `Viewed ${formatTimestamp(note.lastViewedAt)}`
              : `Updated ${formatTimestamp(note.updatedAt)}`}
          </span>
        </div>
        {note.snippet ? (
          <div className="mt-1 line-clamp-2 text-[10.5px] leading-4 text-muted">
            <SearchSnippet text={note.snippet} />
          </div>
        ) : null}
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
          note.pinned && "text-accent-strong",
        )}
      >
        <Pin
          className={cn("h-3.5 w-3.5", note.pinned && "fill-current")}
          strokeWidth={1.9}
        />
      </button>
      {onDelete ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          aria-label={`Delete ${note.title}`}
          title="Delete note"
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-faint transition hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function NoteGroup({
  title,
  notes,
  onOpen,
  onPin,
  onDelete,
  selecting = false,
  selectedIds,
  onSelect,
}: {
  title: string;
  notes: NoteSummary[];
  onOpen: (id: string) => void;
  onPin: (note: NoteSummary) => void;
  onDelete?: (note: NoteSummary) => void;
  selecting?: boolean;
  selectedIds?: Set<string>;
  onSelect?: (id: string) => void;
}) {
  const [visible, setVisible] = useState(5);
  const firstId = notes[0]?.id;

  useEffect(() => {
    setVisible(5);
  }, [firstId, notes.length]);

  if (notes.length === 0) return null;
  const shown = notes.slice(0, visible);
  const remaining = notes.length - shown.length;

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted">
          {notes.length}
        </span>
      </div>
      {shown.map((note) => (
        <NoteRow
          key={note.id}
          note={note}
          onOpen={() => onOpen(note.id)}
          onPin={() => onPin(note)}
          onDelete={onDelete ? () => onDelete(note) : undefined}
          selectable={selecting}
          selected={selectedIds?.has(note.id)}
          onSelect={() => onSelect?.(note.id)}
        />
      ))}
      {notes.length > 5 ? (
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
          <span className="text-[10px] text-faint">
            Showing {shown.length} of {notes.length}
          </span>
          <div className="flex items-center gap-2">
            {visible > 5 ? (
              <button
                type="button"
                onClick={() => setVisible(5)}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
              >
                Show less
              </button>
            ) : null}
            {remaining > 0 ? (
              <button
                type="button"
                onClick={() => setVisible((value) => value + 5)}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-accent-strong transition hover:bg-accent-soft"
              >
                Next {Math.min(5, remaining)}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function VaultListPage() {
  const { query } = useHashRoute();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState(query.get("scope") ?? "all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [archiveScopeTarget, setArchiveScopeTarget] = useState<Scope | null>(
    null,
  );
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<{
    ids: string[];
    label: string;
  } | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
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

  const scopesQuery = useQuery({
    queryKey: ["scopes", includeArchived],
    queryFn: () => listScopes(includeArchived),
  });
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
    () => filteredNotes.filter((note) => note.pinned).slice(0, 5),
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
        .slice(0, 5),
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
  const targetScope =
    scopeFilter !== "all" && scopeFilter !== "unscoped" ? scopeFilter : null;
  const startNewNote = () => {
    const next: Record<string, string> = { new: "1" };
    if (targetScope) next.scope = targetScope;
    navigate("vault", next);
  };
  const openNote = (id: string, find?: string) => {
    void queryClient.invalidateQueries({ queryKey: ["notes"] });
    navigate(
      "vault",
      find ? { note: id, find } : { note: id },
    );
  };
  const pin = (note: NoteSummary) =>
    pinMutation.mutate({ id: note.id, pinned: !note.pinned });
  const toggleSelect = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };
  const askDelete = (note: NoteSummary) =>
    setDeleteTarget({ ids: [note.id], label: note.title });
  const askDeleteSelected = () => {
    if (selectedIds.size === 0) return;
    const ids = [...selectedIds];
    setDeleteTarget({
      ids,
      label: `${ids.length} ${ids.length === 1 ? "note" : "notes"}`,
    });
  };
  const deleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await deleteNote(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast(
        deleteTarget && deleteTarget.ids.length > 1
          ? "Notes moved to the vault trash."
          : "Note moved to the vault trash.",
        "success",
      );
      setDeleteTarget(null);
      stopSelecting();
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const scopes = scopesQuery.data ?? [];
  const selectedScope =
    scopes.find((scope) => scope.id === targetScope) ?? null;
  const unarchiveScopeMutation = useMutation({
    mutationFn: (scope: Scope) => archiveScope(scope.id, false),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      pushToast("Scope unarchived.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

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
        <div className="flex flex-wrap items-center gap-2">
          {selectedScope ? (
            <Button
              variant="secondary"
              onClick={() =>
                selectedScope.archived
                  ? unarchiveScopeMutation.mutate(selectedScope)
                  : setArchiveScopeTarget(selectedScope)
              }
              loading={
                selectedScope.archived &&
                unarchiveScopeMutation.isPending &&
                unarchiveScopeMutation.variables?.id === selectedScope.id
              }
            >
              {selectedScope.archived ? (
                <ArchiveRestore className="h-4 w-4" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              {selectedScope.archived ? "Unarchive scope" : "Archive scope"}
            </Button>
          ) : null}
          {notes.length > 0 ? (
            <Button
              variant={selecting ? "primary" : "secondary"}
              onClick={() => {
                if (selecting) stopSelecting();
                else setSelecting(true);
              }}
            >
              <CheckSquare className="h-4 w-4" />
              {selecting ? "Cancel" : "Select"}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => setImportOpen(true)}>
            <Upload className="h-4 w-4" />
            Import
          </Button>
          <Button
            variant="primary"
            onClick={startNewNote}
          >
            <FilePlus2 className="h-4 w-4" />
            New note
          </Button>
        </div>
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

      {selecting ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent-soft/40 px-3 py-2 text-xs text-ink">
          <span className="font-medium">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={stopSelecting}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={selectedIds.size === 0}
              onClick={askDeleteSelected}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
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
              <Button
                variant="primary"
                onClick={startNewNote}
              >
                <FilePlus2 className="h-4 w-4" />
                Create a note
              </Button>
            ) : undefined
          }
        />
      ) : !debouncedSearch ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <PinnedNotes
              notes={pinnedNotes}
              onOpen={openNote}
              onPin={pin}
              onDelete={askDelete}
              selecting={selecting}
              selectedIds={selectedIds}
              onSelect={toggleSelect}
            />
            <NoteGroup
              title="Recently viewed"
              notes={recentlyViewed}
              onOpen={openNote}
              onPin={pin}
              onDelete={askDelete}
              selecting={selecting}
              selectedIds={selectedIds}
              onSelect={toggleSelect}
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
                onDelete={askDelete}
                selecting={selecting}
                selectedIds={selectedIds}
                onSelect={toggleSelect}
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
              onOpen={() => openNote(note.id, debouncedSearch)}
              onPin={() => pin(note)}
              onDelete={() => askDelete(note)}
              selectable={selecting}
              selected={selectedIds.has(note.id)}
              onSelect={() => toggleSelect(note.id)}
            />
          ))}
        </section>
      )}

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget && deleteTarget.ids.length > 1 ? "Delete notes?" : "Delete note?"}
        description={
          deleteTarget
            ? `“${deleteTarget.label}” will be moved to vault/.trash. Nothing is permanently deleted.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() =>
                deleteTarget && deleteMutation.mutate(deleteTarget.ids)
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted">
          Trash files remain recoverable through the filesystem.
        </p>
      </Dialog>

      <ImportNotesDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        scopes={scopes}
        defaultScope={scopeFilter}
      />
      <ArchiveScopeDialog
        open={Boolean(archiveScopeTarget)}
        onClose={() => setArchiveScopeTarget(null)}
        scope={archiveScopeTarget}
        onArchived={() => {
          setScopeFilter("all");
          navigate("vault");
        }}
      />
    </div>
  );
}

function NewNotePage({ scopeId }: { scopeId: string | null }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef({ title: "", body: "" });
  const creatingRef = useRef(false);
  const leavingRef = useRef(false);
  draftRef.current = { title, body };

  useEffect(() => {
    const timer = window.setTimeout(() => titleRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, []);

  const mutation = useMutation({
    mutationFn: (draft: { title: string; body: string }) =>
      createNote({ title: draft.title.trim(), scopeId, body: draft.body }),
    onSuccess: (note) => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      if (!leavingRef.current) {
        navigate("vault", { note: note.id });
      }
    },
    onError: (cause) => {
      creatingRef.current = false;
      setError(errorMessage(cause));
    },
  });

  const saveDraft = useCallback(() => {
    if (creatingRef.current) return;
    const draft = draftRef.current;
    if (!draft.title.trim()) return;
    creatingRef.current = true;
    setError(null);
    mutation.mutate(draft);
  }, [mutation.mutate]);

  useEffect(() => {
    if (!title.trim()) return;
    const timer = window.setTimeout(saveDraft, 700);
    return () => window.clearTimeout(timer);
  }, [body, saveDraft, title]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line/70 bg-canvas">
        <div className="mx-auto flex w-full max-w-[920px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => {
              leavingRef.current = true;
              if (title.trim()) saveDraft();
              navigate("vault", scopeId ? { scope: scopeId } : undefined);
            }}
            className="group -ml-1.5 inline-flex w-fit items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
            Vault
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[920px] flex-col px-4 pb-20 pt-6 sm:px-6 lg:px-8 lg:pt-8">
          <input
            ref={titleRef}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
              }
            }}
            maxLength={200}
            aria-label="Note title"
            placeholder="Note title"
            className="w-full border-0 bg-transparent text-[36px] font-semibold leading-[1.12] tracking-[-0.035em] text-ink outline-none placeholder:text-faint sm:text-[40px]"
          />
          <hr className="mt-5 border-0 border-t border-line/70" />
          <div className="mt-6">
            <Suspense fallback={<div className="px-4 py-8"><Spinner label="Loading editor…" /></div>}>
              <WysiwygEditor
                defaultValue=""
                resetKey="new-note"
                className="vault-note-editor"
                onChange={setBody}
                placeholder="Start writing…"
              />
            </Suspense>
          </div>
          {error ? (
            <p className="mt-3 rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function NoteEditorPage({
  id,
  initialFind = "",
}: {
  id: string;
  initialFind?: string;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [modifiedAt, setModifiedAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const bodyRef = useRef("");
  const loadedBodyRef = useRef("");
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(true);
  const editorRef = useRef<WysiwygEditorHandle>(null);
  const noteScrollRef = useRef<HTMLDivElement>(null);
  const noteContentRef = useRef<HTMLDivElement>(null);
  const [findOpen, setFindOpen] = useState(Boolean(initialFind));
  const [findSeed, setFindSeed] = useState(initialFind);
  const repairingImagesRef = useRef(false);
  const latestRef = useRef({ title: "", body: "", modifiedAt, dirty, saving });
  const dirtyRef = useRef(dirty);
  const currentNoteIdRef = useRef(id);
  const loadedNoteIdRef = useRef<string | null>(null);
  const saveRef = useRef<(force?: boolean, silent?: boolean) => void>(() => {});

  const detailQuery = useQuery({
    queryKey: ["notes", "detail", id],
    queryFn: () => readNote(id),
  });
  const loadedTitle = detailQuery.data?.note?.title?.trim() ?? "";

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("growlog:window-title", { detail: loadedTitle }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("growlog:window-title", { detail: "" }),
      );
    };
  }, [loadedTitle]);

  const scopesQuery = useQuery({
    queryKey: ["scopes"],
    queryFn: () => listScopes(),
  });
  const pinMutation = useNotePin();

  const downloadMutation = useMutation({
    mutationFn: () => downloadNoteMarkdown({ title, body: bodyRef.current }),
    onSuccess: (path) => pushToast(`Markdown saved to ${path}`, "success"),
    onError: (cause) => setError(errorMessage(cause)),
  });

  useEffect(() => {
    setEditing(true);
  }, [id]);

  useEffect(() => {
    setFindSeed(initialFind);
    setFindOpen(Boolean(initialFind));
  }, [id, initialFind]);

  const openFind = useCallback(() => {
    let selected = "";
    const selection = window.getSelection();
    if (
      selection &&
      selection.rangeCount > 0 &&
      noteContentRef.current?.contains(selection.anchorNode)
    ) {
      selected = selection.toString().replace(/\s+/g, " ").trim();
    }
    setFindSeed(selected.slice(0, 200));
    setFindOpen(true);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        findOpen ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }
      event.preventDefault();
      openFind();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [findOpen, openFind]);

  useEffect(() => {
    localStorage.setItem("growlog-last-note", id);
  }, [id]);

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
    bodyRef.current = detail.body;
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
      void queryClient.invalidateQueries({ queryKey: ["notes", "created-on"] });
      void queryClient.invalidateQueries({ queryKey: ["notes", "touched-on"] });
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
        bodyRef.current = detail.body;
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
      body: bodyRef.current,
      expectedModifiedAt: modifiedAt,
    });
  };
  saveRef.current = save;
  latestRef.current = { title, body: bodyRef.current, modifiedAt, dirty, saving };
  dirtyRef.current = dirty;
  currentNoteIdRef.current = id;

  // Locking or unlocking changes ProseMirror's editable state, and locking also
  // saves the note. Either can make the note scroll container jump back to the
  // top, so hold the reading position for a beat while the editor settles.
  // A real wheel/touch scroll cancels the guard immediately.
  const toggleEditing = useCallback(() => {
    const container = noteScrollRef.current;
    const top = container?.scrollTop ?? 0;
    if (container) {
      const started = performance.now();
      let cancelled = false;
      const cancel = () => {
        cancelled = true;
        window.removeEventListener("wheel", cancel, true);
        window.removeEventListener("touchstart", cancel, true);
      };
      const restore = () => {
        if (cancelled) return;
        const current = noteScrollRef.current;
        if (current && Math.abs(current.scrollTop - top) > 1) {
          current.scrollTop = top;
        }
        if (performance.now() - started < 800) {
          requestAnimationFrame(restore);
        } else {
          cancel();
        }
      };
      window.addEventListener("wheel", cancel, true);
      window.addEventListener("touchstart", cancel, true);
      requestAnimationFrame(restore);
    }
    if (editing) save(false, true);
    setEditing((value) => !value);
  }, [editing, save]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        save();
        return;
      }
      if (key === "l") {
        event.preventDefault();
        toggleEditing();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [modifiedAt, saving, title, toggleEditing]);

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
  }, [conflict, detailQuery.data, dirty, error, id, saving, title]);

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
          void queryClient.invalidateQueries({ queryKey: ["notes", "created-on"] });
          void queryClient.invalidateQueries({ queryKey: ["notes", "touched-on"] });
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
      bodyRef.current = result.data.body;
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
      bodyRef.current = detail.body;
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

  const repairEmbeddedImages = async (markdown: string) => {
    const pattern = /!\[[^\]]*\]\(((?:blob:|data:image\/)[^)]+)\)/g;
    const sources = [
      ...new Set([...markdown.matchAll(pattern)].map((match) => match[1])),
    ];
    let repaired = markdown;
    const replacements: Record<string, string> = {};
    for (const [index, source] of sources.entries()) {
      const response = await fetch(source);
      if (!response.ok) throw new Error("The pasted image could not be read.");
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) {
        throw new Error("The pasted content is not an image.");
      }
      const extension = imageExtensionForMime(blob.type);
      const file = new File([blob], `pasted-image-${index + 1}.${extension}`, {
        type: blob.type,
      });
      const attachment = await saveAttachment({
        noteId: id,
        fileName: file.name,
        mimeType: file.type,
        dataBase64: await fileToBase64(file),
      });
      const replacement = `../${attachment.filePath}`;
      repaired = repaired.split(source).join(replacement);
      replacements[source] = replacement;
    }
    if (/(?:blob:|data:image\/)/.test(repaired)) {
      throw new Error("Some pasted images could not be saved.");
    }
    return { markdown: repaired, replacements };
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
    const path = await readNoteImage(id, source);
    // readNoteImage now returns a vault-local file path; resolve it through
    // Tauri's asset protocol to avoid base64-encoding the whole image.
    return path.startsWith("asset://") || path.includes("://")
      ? path
      : convertFileSrc(path);
  };

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto w-full max-w-[1000px] px-4 py-8 sm:px-6">
        <Spinner label="Opening note…" />
      </div>
    );
  }
  if (detailQuery.error || !detailQuery.data) {
    return (
      <div className="mx-auto flex w-full max-w-[800px] flex-col gap-4 px-4 py-8 sm:px-6">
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
  const missing = detailQuery.data.missing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line/70 bg-canvas">
        <div className="mx-auto flex w-full max-w-[920px] flex-wrap items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => navigate("vault")}
            className="group -ml-1.5 inline-flex w-fit items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
            Vault
          </button>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={openFind}
              aria-label="Find in note"
              title="Find in note (Ctrl+F)"
              className="h-8 w-8 px-0"
            >
              <Search className="h-3.5 w-3.5" />
            </Button>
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
              onClick={toggleEditing}
              aria-label={editing ? "Lock note" : "Unlock note"}
              title={editing ? "Lock note (Ctrl+L)" : "Unlock note (Ctrl+L)"}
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

      <div ref={noteScrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[920px] flex-col px-4 pb-20 pt-4 sm:px-6 lg:px-8 lg:pt-5">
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

          <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <input
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      setDirty(true);
                      setError(null);
                    }}
                    readOnly={!editing}
                    tabIndex={editing ? undefined : -1}
                    maxLength={200}
                    aria-label="Note title"
                    className={cn(
                      "w-full border-0 bg-transparent text-[30px] font-semibold leading-[1.12] tracking-[-0.035em] text-ink outline-none placeholder:text-faint sm:text-[40px]",
                      !editing && "cursor-default",
                    )}
                    placeholder="Note title"
                  />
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
                  disabled={!editing || dirty || moveMutation.isPending}
                  ariaLabel="Note scope"
                  className="mt-1 w-full shrink-0 sm:w-[176px]"
                />
          </div>

          <hr className="mt-5 border-0 border-t border-line/70" />

          <div ref={noteContentRef} className="mt-6">
            <Suspense fallback={<div className="px-4 py-8"><Spinner label="Loading editor…" /></div>}>
              <WysiwygEditor
                ref={editorRef}
                defaultValue={body}
                resetKey={`${id}-${editorKey}`}
                readOnly={!editing}
                className="vault-note-editor"
                onChange={(markdown) => {
                  if (/(?:blob:|data:image\/)/.test(markdown)) {
                    if (repairingImagesRef.current) return;
                    repairingImagesRef.current = true;
                    void repairEmbeddedImages(markdown)
                      .then(({ markdown: repaired, replacements }) => {
                        // Swap the temporary URL inside the editor instead of
                        // rebuilding it, so Ctrl+Z / Ctrl+Y keep the image
                        // paste in a single undo step.
                        if (!editorRef.current?.replaceImageSources(replacements)) {
                          setEditorKey((value) => value + 1);
                        }
                        setBody(repaired);
                        bodyRef.current = repaired;
                        loadedBodyRef.current = repaired;
                        setDirty(true);
                        setError(null);
                      })
                      .catch((cause) => {
                        setError(errorMessage(cause));
                        setEditorKey((value) => value + 1);
                        pushToast(
                          "Could not save that image. Use the image upload button instead.",
                          "error",
                        );
                      })
                      .finally(() => {
                        repairingImagesRef.current = false;
                      });
                    return;
                  }
                  bodyRef.current = markdown;
                  latestRef.current.body = markdown;
                  if (markdown !== loadedBodyRef.current) {
                    if (!dirtyRef.current) {
                      dirtyRef.current = true;
                      setDirty(true);
                    }
                    if (error) setError(null);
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
            </Suspense>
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
      <NoteFind
        open={findOpen}
        onClose={() => {
          setFindOpen(false);
          editorRef.current?.focus();
        }}
        scrollRef={noteScrollRef}
        contentRef={noteContentRef}
        seedQuery={findSeed}
      />
    </div>
  );
}

export function PinnedNotes({
  notes,
  onOpen,
  onPin,
  onDelete,
  selecting = false,
  selectedIds,
  onSelect,
}: {
  notes: NoteSummary[];
  onOpen: (id: string) => void;
  onPin: (note: NoteSummary) => void;
  onDelete?: (note: NoteSummary) => void;
  selecting?: boolean;
  selectedIds?: Set<string>;
  onSelect?: (id: string) => void;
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
            onDelete={onDelete ? () => onDelete(note) : undefined}
            selectable={selecting}
            selected={selectedIds?.has(note.id)}
            onSelect={() => onSelect?.(note.id)}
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
  const isNew = query.get("new") === "1";

  useEffect(() => {
    if (vaultResumeHandled) return;
    vaultResumeHandled = true;
    if (noteId || isNew || query.get("scope")) return;
    const lastNote = localStorage.getItem("growlog-last-note");
    if (lastNote) navigate("vault", { note: lastNote });
  }, [isNew, noteId, query]);

  if (noteId) {
    return (
      <NoteEditorPage
        id={noteId}
        initialFind={query.get("find")?.trim() ?? ""}
      />
    );
  }
  if (isNew) return <NewNotePage scopeId={query.get("scope")} />;
  return <VaultListPage />;
}
