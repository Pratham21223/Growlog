import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ChevronDown,
  Download,
  FileArchive,
  FolderPlus,
  FolderOpen,
  Boxes,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import {
  archiveScope,
  exportScopeZip,
  importMarkdownFolder,
  importMarkdownZipScope,
  importMarkdownZipScopeData,
  listScopes,
  type Scope,
} from "@/lib/api";
import { isMobile } from "@/lib/platform";
import { navigate } from "@/lib/router";
import { cn, errorMessage } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import { Badge, Button, EmptyState, Spinner } from "@/components/ui";
import { ScopeIcon } from "@/components/ScopeIcon";
import {
  ArchiveScopeDialog,
  DeleteScopeDialog,
  ScopeFormDialog,
} from "@/components/ScopeDialogs";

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

function ImportMenu({
  onFolder,
  onZip,
  loading,
  allowFolder,
}: {
  onFolder: () => void;
  onZip: () => void;
  loading: boolean;
  allowFolder: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="secondary"
        onClick={() => setOpen((current) => !current)}
        loading={loading}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Upload className="h-4 w-4" />
        Import
        <ChevronDown
          className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
        />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute left-0 z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.55)]"
        >
          {allowFolder ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onFolder();
              }}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-2 focus:bg-surface-2 focus:outline-none"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
                <FolderOpen className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] font-medium text-ink">Folder</span>
                <span className="mt-0.5 block text-[10px] leading-4 text-faint">
                  Create a scope from a folder of Markdown notes.
                </span>
              </span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onZip();
            }}
            className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-2 focus:bg-surface-2 focus:outline-none"
          >
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
              <FileArchive className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-medium text-ink">
                ZIP archive
              </span>
              <span className="mt-0.5 block text-[10px] leading-4 text-faint">
                Extract its Markdown files into a new scope.
              </span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ScopeCard({
  scope,
  onOpen,
  onEdit,
  onDelete,
  onDownload,
  onArchive,
  downloading,
  archiving,
}: {
  scope: Scope;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onArchive: () => void;
  downloading: boolean;
  archiving: boolean;
}) {
  return (
    <article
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
      className={cn(
        "group relative flex cursor-pointer flex-col rounded-2xl border border-line bg-surface p-4 shadow-[0_14px_40px_-34px_rgba(0,0,0,0.5)] transition hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
        scope.archived && "opacity-75",
      )}
    >
      <div className="flex items-start gap-3">
        <ScopeIcon icon={scope.icon} color={scope.color} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-ink">{scope.name}</h3>
            {scope.archived ? <Badge>Archived</Badge> : null}
          </div>
          <p className="mt-0.5 text-[10px] text-faint">
            {scope.taskCount} tasks · {scope.noteCount} notes
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDownload();
            }}
            disabled={downloading}
            aria-label={`Download ${scope.name} as a ZIP archive`}
            title="Download as ZIP"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink disabled:cursor-wait disabled:opacity-60"
          >
            {downloading ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onArchive();
              }}
              disabled={archiving}
              aria-label={
                scope.archived
                  ? `Unarchive ${scope.name}`
                  : `Archive ${scope.name}`
              }
              title={scope.archived ? "Unarchive scope" : "Archive scope"}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink disabled:cursor-wait disabled:opacity-60"
            >
              {archiving ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : scope.archived ? (
                <ArchiveRestore className="h-3.5 w-3.5" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onEdit();
              }}
              aria-label={`Edit ${scope.name}`}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-surface-2 hover:text-ink"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onDelete();
              }}
              aria-label={`Delete ${scope.name}`}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-danger/10 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
      <p className="mt-3 line-clamp-2 min-h-10 text-xs leading-5 text-muted">
        {scope.description || "No description yet."}
      </p>
      <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
        <Badge>{scope.taskCount} tasks</Badge>
        <Badge>{scope.noteCount} notes</Badge>
        <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-accent-strong opacity-70 transition group-hover:opacity-100">
          Notes <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </article>
  );
}

export function ScopesPage() {
  const [showArchived, setShowArchived] = useState(false);
  const query = useQuery({
    queryKey: ["scopes", showArchived],
    queryFn: () => listScopes(showArchived),
  });
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Scope | null>(null);
  const [deleting, setDeleting] = useState<Scope | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Scope | null>(null);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const importMutation = useMutation({
    mutationFn: ({
      kind,
      path,
      fileName,
      dataBase64,
    }: {
      kind: "folder" | "zip" | "zip-data";
      path?: string;
      fileName?: string;
      dataBase64?: string;
    }) => {
      if (kind === "folder") return importMarkdownFolder(path ?? "");
      if (kind === "zip") return importMarkdownZipScope(path ?? "");
      return importMarkdownZipScopeData({
        fileName: fileName ?? "notes.zip",
        dataBase64: dataBase64 ?? "",
      });
    },
    onSuccess: ({ scope, imported, skipped }) => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast(
        `Imported ${imported} Markdown ${
          imported === 1 ? "file" : "files"
        } into “${scope.name}”${skipped > 0 ? ` · ${skipped} skipped` : ""}.`,
        "success",
      );
      navigate("vault", { scope: scope.id });
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

  const exportMutation = useMutation({
    mutationFn: (scope: Scope) => exportScopeZip(scope.id),
    onSuccess: (info) =>
      pushToast(
        `ZIP saved to ${info.path}${info.noteCount === 1 ? " · 1 note" : ` · ${info.noteCount} notes`}.`,
        "success",
      ),
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

  const unarchiveMutation = useMutation({
    mutationFn: (scope: Scope) => archiveScope(scope.id, false),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast("Scope unarchived.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

  const chooseFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Choose a folder",
      });
      if (typeof selected === "string") {
        importMutation.mutate({ kind: "folder", path: selected });
      }
    } catch (cause) {
      pushToast(errorMessage(cause), "error");
    }
  };

  const chooseZip = async () => {
    if (isMobile) {
      zipInputRef.current?.click();
      return;
    }
    try {
      const selected = await open({
        directory: false,
        multiple: false,
        filters: [{ name: "ZIP archive", extensions: ["zip"] }],
        title: "Choose a ZIP archive",
      });
      if (typeof selected === "string") {
        importMutation.mutate({ kind: "zip", path: selected });
      }
    } catch (cause) {
      pushToast(errorMessage(cause), "error");
    }
  };

  const chooseZipFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      importMutation.mutate({
        kind: "zip-data",
        fileName: file.name,
        dataBase64: await fileToBase64(file),
      });
    } catch (cause) {
      pushToast(errorMessage(cause), "error");
    }
  };

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (scope: Scope) => {
    setEditing(scope);
    setFormOpen(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-6 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            Scopes
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
            Areas of work and learning
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => setShowArchived((value) => !value)}
          >
            <Archive className="h-4 w-4" />
            {showArchived ? "Hide archived" : "Show archived"}
          </Button>
          <ImportMenu
            onFolder={() => void chooseFolder()}
            onZip={() => void chooseZip()}
            loading={importMutation.isPending}
            allowFolder={!isMobile}
          />
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New scope
          </Button>
        </div>
      </header>

      {query.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading scopes…" />
        </div>
      ) : query.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {query.error instanceof Error ? query.error.message : String(query.error)}
        </div>
      ) : query.data && query.data.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {query.data.map((scope) => (
            <ScopeCard
              key={scope.id}
              scope={scope}
              onOpen={() => navigate("vault", { scope: scope.id })}
              onEdit={() => openEdit(scope)}
              onDelete={() => setDeleting(scope)}
              onDownload={() => exportMutation.mutate(scope)}
              onArchive={() =>
                scope.archived
                  ? unarchiveMutation.mutate(scope)
                  : setArchiveTarget(scope)
              }
              downloading={
                exportMutation.isPending &&
                exportMutation.variables?.id === scope.id
              }
              archiving={
                unarchiveMutation.isPending &&
                unarchiveMutation.variables?.id === scope.id
              }
            />
          ))}
          <button
            type="button"
            onClick={openCreate}
            className="flex min-h-[164px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong bg-surface/40 text-xs font-medium text-muted transition hover:border-accent/40 hover:bg-accent-soft/30 hover:text-accent-strong"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-2">
              <FolderPlus className="h-4 w-4" />
            </span>
            Add another scope
          </button>
        </div>
      ) : (
        <EmptyState
          icon={<Boxes className="h-4 w-4" />}
          title="No scopes yet"
          body="Start with the areas you actually work in — CP, Dev, Debian, Python, System Design, or something personal. You can rename or delete them later."
          action={
            <Button variant="primary" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Create your first scope
            </Button>
          }
        />
      )}

      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void chooseZipFile(file);
        }}
      />

      <ScopeFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        scope={editing}
      />
      <ArchiveScopeDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        scope={archiveTarget}
      />
      <DeleteScopeDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        scope={deleting}
        scopes={query.data ?? []}
      />
    </div>
  );
}
