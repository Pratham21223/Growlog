import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Trash2 } from "lucide-react";
import {
  createScope,
  deleteScope,
  updateScope,
  type Scope,
} from "@/lib/api";
import { useToast } from "@/lib/toast";
import {
  Button,
  Dialog,
  Field,
  Input,
  Textarea,
} from "@/components/ui";
import { ScopeSelect } from "@/components/ScopeSelect";
import {
  SCOPE_COLORS,
  SCOPE_ICONS,
  ScopeIcon,
} from "@/components/ScopeIcon";
import { cn } from "@/lib/utils";

export function ScopeFormDialog({
  open,
  onClose,
  scope,
}: {
  open: boolean;
  onClose: () => void;
  scope: Scope | null;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(SCOPE_COLORS[0]);
  const [icon, setIcon] = useState("folder");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setName(scope?.name ?? "");
    setDescription(scope?.description ?? "");
    setColor(scope?.color ?? SCOPE_COLORS[0]);
    setIcon(scope?.icon ?? "folder");
    setError(null);
  }, [open, scope]);

  const mutation = useMutation({
    mutationFn: async () => {
      const input = { name, description, color, icon };
      return scope ? updateScope(scope.id, input) : createScope(input);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast(scope ? "Scope updated." : `Scope “${saved.name}” created.`, "success");
      onClose();
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Scope name is required.");
      return;
    }
    mutation.mutate();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={scope ? "Edit scope" : "New scope"}
      description={
        scope
          ? "Rename it or change how it looks. Existing tasks and notes stay attached."
          : "Scopes group tasks and notes by area of work or learning."
      }
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="scope-form"
            loading={mutation.isPending}
          >
            {scope ? "Save changes" : "Create scope"}
          </Button>
        </>
      }
    >
      <form id="scope-form" onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas px-3.5 py-3">
          <ScopeIcon icon={icon} color={color} size="lg" />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-ink">
              {name.trim() || "New scope"}
            </div>
            <div className="mt-0.5 text-[10px] text-faint">
              {description.trim() || "No description yet"}
            </div>
          </div>
        </div>

        <Field label="Name" hint={`${name.length}/60`}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Competitive Programming"
            maxLength={60}
            required
          />
        </Field>

        <Field label="Description" hint="Optional">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What belongs in this scope?"
            rows={3}
            maxLength={500}
          />
        </Field>

        <Field label="Color">
          <div className="flex flex-wrap gap-2">
            {SCOPE_COLORS.map((value) => (
              <button
                key={value}
                type="button"
                aria-label={`Use color ${value}`}
                aria-pressed={color === value}
                onClick={() => setColor(value)}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full transition",
                  color === value && "ring-2 ring-offset-2 ring-offset-surface",
                )}
                style={{ backgroundColor: value, boxShadow: `0 0 0 1px ${value}` }}
              >
                {color === value ? (
                  <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />
                ) : null}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Icon">
          <div className="grid grid-cols-6 gap-1.5 rounded-xl border border-line bg-canvas p-2">
            {SCOPE_ICONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={icon === item.key}
                  onClick={() => setIcon(item.key)}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-lg transition",
                    icon === item.key
                      ? "bg-accent-soft text-accent-strong"
                      : "text-muted hover:bg-surface-2 hover:text-ink",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>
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

export function DeleteScopeDialog({
  open,
  onClose,
  scope,
  scopes,
}: {
  open: boolean;
  onClose: () => void;
  scope: Scope | null;
  scopes: Scope[];
}) {
  const [reassignTo, setReassignTo] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setReassignTo("");
    setError(null);
  }, [open]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!scope) return;
      return deleteScope(scope.id, reassignTo || null);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast("Scope deleted. Its tasks and notes were preserved.", "success");
      onClose();
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  if (!scope) return null;
  const hasRelated = scope.taskCount > 0 || scope.noteCount > 0;
  const alternatives = scopes.filter((item) => item.id !== scope.id);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Delete “${scope.name}”?`}
      description="The scope folder and its entries are not deleted. Existing tasks and notes are reassigned."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            type="button"
            loading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete scope
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs leading-5 text-muted">
          {hasRelated
            ? `${scope.taskCount} task(s) and ${scope.noteCount} note(s) belong to this scope. Choose where they should go.`
            : "This scope is empty. Deleting it only removes the category; the folder is removed if empty."}
        </div>

        {hasRelated ? (
          <Field label="Move related items to">
            <ScopeSelect
              scopes={alternatives}
              value={reassignTo}
              onChange={setReassignTo}
              ariaLabel="Move related items to"
            />
          </Field>
        ) : null}

        {error ? (
          <p className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
