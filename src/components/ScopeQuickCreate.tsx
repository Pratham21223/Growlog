import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { createScope, type Scope } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { Button, Dialog, Field, Input } from "@/components/ui";
import {
  SCOPE_COLORS,
  SCOPE_ICONS,
  ScopeIcon,
} from "@/components/ScopeIcon";
import { cn } from "@/lib/utils";

/**
 * Compact scope creator used from a scope dropdown, so choosing "New scope…"
 * never interrupts whatever task or note is being edited.
 */
export function ScopeQuickCreateDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (scope: Scope) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(SCOPE_COLORS[0]);
  const [icon, setIcon] = useState("folder");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setName("");
    setColor(SCOPE_COLORS[0]);
    setIcon("folder");
    setError(null);
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => createScope({ name, color, icon }),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      pushToast(`Scope “${saved.name}” created.`, "success");
      onCreated(saved);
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
      title="New scope"
      description="It will be selected here as soon as it is created."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="scope-quick-form"
            loading={mutation.isPending}
          >
            Create scope
          </Button>
        </>
      }
    >
      <form
        id="scope-quick-form"
        onSubmit={submit}
        className="flex flex-col gap-4"
      >
        <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas px-3.5 py-3">
          <ScopeIcon icon={icon} color={color} size="lg" />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-ink">
              {name.trim() || "New scope"}
            </div>
            <div className="mt-0.5 text-[10px] text-faint">
              Tasks and notes can live here.
            </div>
          </div>
        </div>

        <Field label="Name" hint={`${name.length}/60`}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. System Design"
            maxLength={60}
            required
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
                style={{
                  backgroundColor: value,
                  boxShadow: `0 0 0 1px ${value}`,
                }}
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
