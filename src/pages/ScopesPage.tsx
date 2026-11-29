import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  FolderPlus,
  FolderOpen,
  Boxes,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { listScopes, type Scope } from "@/lib/api";
import { importFolderAsScope } from "@/lib/markdownImport";
import { navigate } from "@/lib/router";
import { errorMessage } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import { Badge, Button, EmptyState, Spinner } from "@/components/ui";
import { ScopeIcon } from "@/components/ScopeIcon";
import {
  DeleteScopeDialog,
  ScopeFormDialog,
} from "@/components/ScopeDialogs";

function ScopeCard({
  scope,
  onOpen,
  onEdit,
  onDelete,
}: {
  scope: Scope;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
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
      className="group relative flex cursor-pointer flex-col rounded-2xl border border-line bg-surface p-4 shadow-[0_14px_40px_-34px_rgba(0,0,0,0.5)] transition hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <div className="flex items-start gap-3">
        <ScopeIcon icon={scope.icon} color={scope.color} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-ink">{scope.name}</h3>
          <p className="mt-0.5 text-[10px] text-faint">
            {scope.taskCount} tasks · {scope.noteCount} notes
          </p>
        </div>
        <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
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
  const query = useQuery({ queryKey: ["scopes"], queryFn: listScopes });
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Scope | null>(null);
  const [deleting, setDeleting] = useState<Scope | null>(null);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    folderInputRef.current?.setAttribute("directory", "");
  }, []);

  const folderMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const markdown = files.filter((file) => /\.md$/i.test(file.name));
      if (markdown.length === 0) {
        throw new Error("That folder does not contain any .md files.");
      }
      const firstPath =
        (markdown[0] as File & { webkitRelativePath?: string })
          .webkitRelativePath ?? "";
      const folderName =
        firstPath.split("/")[0] || "Imported notes";
      const payload = await Promise.all(
        markdown.map(async (file) => ({
          name: file.name,
          text: await file.text(),
        })),
      );
      return importFolderAsScope(payload, folderName);
    },
    onSuccess: ({ scope, imported }) => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast(
        `Imported ${imported} Markdown ${
          imported === 1 ? "file" : "files"
        } into “${scope.name}”.`,
        "success",
      );
      navigate("vault", { scope: scope.id });
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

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
          <input
            ref={folderInputRef}
            type="file"
            multiple
            accept=".md,text/markdown"
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) folderMutation.mutate(files);
            }}
          />
          <Button
            variant="secondary"
            onClick={() => folderInputRef.current?.click()}
            loading={folderMutation.isPending}
          >
            <FolderOpen className="h-4 w-4" />
            Import folder
          </Button>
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

      <ScopeFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        scope={editing}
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
