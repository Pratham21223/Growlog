import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { getSyncStatus, type SyncStatus } from "@/lib/api";
import { navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

const LABELS: Record<SyncStatus["state"], string> = {
  synced: "Synced",
  syncing: "Synchronizing",
  offline: "Offline",
  error: "Sync error",
};

const ICONS = {
  synced: CheckCircle2,
  syncing: RefreshCw,
  offline: WifiOff,
  error: AlertTriangle,
} as const;

export function SyncIndicator({
  compact = false,
  showWhenSynced = false,
  className,
}: {
  compact?: boolean;
  showWhenSynced?: boolean;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["sync-status"],
    queryFn: getSyncStatus,
    refetchInterval: 4_000,
    retry: 0,
  });

  useEffect(() => {
    const unlisten = listen<SyncStatus>("growlog:sync-status", (event) => {
      queryClient.setQueryData(["sync-status"], event.payload);
    });
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, [queryClient]);

  const status = statusQuery.data;
  const state: SyncStatus["state"] = statusQuery.isError
    ? "error"
    : status?.state ?? "offline";
  const Icon = ICONS[state];
  const label = status?.enabled === false ? "Offline" : LABELS[state];
  const title = status?.message ?? "LAN synchronization status";

  // The top bar stays quiet during normal operation. Settings can opt into
  // always showing the full status.
  if (state === "synced" && !showWhenSynced) return null;

  return (
    <button
      type="button"
      onClick={() => navigate("settings")}
      title={title}
      aria-label={`${label}. ${title}`}
      aria-live="polite"
      aria-busy={state === "syncing"}
      className={cn(
        "animate-rise inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-medium transition-colors duration-300",
        state === "synced" &&
          "border-accent/25 bg-accent-soft/60 text-accent-strong hover:bg-accent-soft",
        state === "syncing" &&
          "border-line bg-surface-2 text-muted",
        state === "offline" &&
          "border-line bg-surface-2/60 text-faint hover:text-muted",
        state === "error" &&
          "border-danger/25 bg-danger/5 text-danger",
        compact && "px-1.5",
        className,
      )}
    >
      <Icon
        className={cn(
          "h-3 w-3",
          state === "syncing" && "animate-spin",
        )}
        strokeWidth={2}
      />
      {compact && state === "syncing" ? null : <span>{label}</span>}
      {state === "syncing" && (status?.pendingChanges ?? 0) > 0 ? (
        <span className="font-mono text-[9px] opacity-70">
          {status?.pendingChanges}
        </span>
      ) : null}
    </button>
  );
}
