import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Check,
  Command,
  FolderOpen,
  Moon,
  Repeat,
  RotateCcw,
  Sun,
  SunMoon,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  clearSyncConflicts,
  createBackup,
  deleteBackup,
  getPairingStatus,
  getSettings,
  getSyncStatus,
  listBackups,
  listSyncConflicts,
  pairWithDesktop,
  regeneratePairingKey,
  restartApp,
  restoreBackup,
  setAutostart,
  setLanSyncEnabled,
  setPairingRequired,
  setVaultPath,
  showCaptureWindow,
  syncNow,
  type BackupInfo,
  type PairingStatus,
  type SyncStatus,
} from "@/lib/api";
import { isMobile } from "@/lib/platform";
import { useTheme, type ThemePreference } from "@/lib/theme";
import {
  applyFontScale,
  FONT_SCALES,
  storedFontScale,
} from "@/lib/appearance";
import { useToast } from "@/lib/toast";
import { navigate } from "@/lib/router";
import {
  formatShortcut,
  getSearchShortcut,
  saveSearchShortcut,
} from "@/lib/searchShortcut";
import { errorMessage } from "@/lib/utils";
import { Button, Dialog, Field, Input, Spinner } from "@/components/ui";
import { SyncIndicator } from "@/components/SyncIndicator";
import { ShortcutRecorder } from "@/components/ShortcutRecorder";
import { cn } from "@/lib/utils";

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  icon: typeof Sun;
}[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "auto", label: "Auto", icon: SunMoon },
];

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBackupDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function SettingsPage({
  name,
  onNameChange,
}: {
  name: string;
  onNameChange: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const { preference, setPreference } = useTheme();
  const { pushToast } = useToast();
  const [nameDraft, setNameDraft] = useState(name);
  const [fontScale, setFontScale] = useState(storedFontScale);
  const [vaultPath, setVaultPathValue] = useState("");
  const [searchShortcut, setSearchShortcutState] = useState(getSearchShortcut);
  const [confirmVault, setConfirmVault] = useState(false);
  const [pairingPin, setPairingPin] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<BackupInfo | null>(null);
  const [deleteBackupTarget, setDeleteBackupTarget] =
    useState<BackupInfo | null>(null);

  useEffect(() => setNameDraft(name), [name]);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: getSettings,
  });
  const backupsQuery = useQuery({
    queryKey: ["backups"],
    queryFn: listBackups,
  });
  const syncQuery = useQuery({
    queryKey: ["sync-status"],
    queryFn: getSyncStatus,
    refetchInterval: 4_000,
    retry: 0,
  });
  const pairingQuery = useQuery({
    queryKey: ["pairing-status"],
    queryFn: getPairingStatus,
    retry: 0,
  });
  const conflictsQuery = useQuery({
    queryKey: ["sync-conflicts"],
    queryFn: () => listSyncConflicts(10),
    refetchInterval: 15_000,
    retry: 0,
  });
  const backupMutation = useMutation({
    mutationFn: createBackup,
    onSuccess: (backup) => {
      void queryClient.invalidateQueries({ queryKey: ["backups"] });
      pushToast(`Backup created: ${backup.fileName}`, "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const deleteBackupMutation = useMutation({
    mutationFn: (backup: BackupInfo) => deleteBackup(backup.path),
    onSuccess: () => {
      setDeleteBackupTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["backups"] });
      pushToast("Backup deleted.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const restoreMutation = useMutation({
    mutationFn: (backup: BackupInfo) => restoreBackup(backup.path),
    onSuccess: () => {
      setRestoreTarget(null);
      pushToast("Restore staged. Restarting Growlog…", "success");
      window.setTimeout(() => {
        void restartApp().catch((cause) => pushToast(errorMessage(cause), "error"));
      }, 1200);
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const lanSyncMutation = useMutation({
    mutationFn: (enabled: boolean) => setLanSyncEnabled(enabled),
    onSuccess: (status: SyncStatus) => {
      queryClient.setQueryData(["sync-status"], status);
      void queryClient.invalidateQueries({ queryKey: ["sync-status"] });
      pushToast(
        status.enabled ? "LAN sync enabled." : "LAN sync disabled.",
        status.enabled ? "success" : "info",
      );
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const syncNowMutation = useMutation({
    mutationFn: syncNow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sync-status"] });
      pushToast("Looking for your Growlog devices…", "info");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const clearConflictsMutation = useMutation({
    mutationFn: clearSyncConflicts,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sync-conflicts"] });
      void queryClient.invalidateQueries({ queryKey: ["sync-status"] });
      pushToast("Sync conflict journal cleared.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const pairingToggleMutation = useMutation({
    mutationFn: (required: boolean) => setPairingRequired(required),
    onSuccess: (status: PairingStatus) => {
      queryClient.setQueryData(["pairing-status"], status);
      pushToast(
        status.required ? "Pairing key required." : "Pairing key disabled.",
        "success",
      );
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const regenerateKeyMutation = useMutation({
    mutationFn: regeneratePairingKey,
    onSuccess: (status: PairingStatus) => {
      queryClient.setQueryData(["pairing-status"], status);
      pushToast("Pairing key regenerated.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });
  const pairMutation = useMutation({
    mutationFn: () => pairWithDesktop(pairingPin),
    onSuccess: (desktop) => {
      setPairingPin("");
      void queryClient.invalidateQueries({ queryKey: ["pairing-status"] });
      void queryClient.invalidateQueries({ queryKey: ["sync-status"] });
      pushToast(`Paired with ${desktop}.`, "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

  const autostartMutation = useMutation({
    mutationFn: (enabled: boolean) => setAutostart(enabled),
    onSuccess: (enabled) => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      pushToast(enabled ? "Growlog will start at login." : "Autostart disabled.", "success");
    },
    onError: (cause) => pushToast(errorMessage(cause), "error"),
  });

  const changeSearchShortcut = (shortcut: string) => {
    setSearchShortcutState(shortcut);
    void saveSearchShortcut(shortcut)
      .then((saved) =>
        pushToast(`Search shortcut set to ${formatShortcut(saved)}.`, "success"),
      )
      .catch((cause) => pushToast(errorMessage(cause), "error"));
  };

  useEffect(() => {
    if (settingsQuery.data) setVaultPathValue(settingsQuery.data.vaultPath);
  }, [settingsQuery.data]);

  const vaultMutation = useMutation({
    mutationFn: () => setVaultPath(vaultPath),
    onSuccess: (path) => {
      setVaultPathValue(path);
      setConfirmVault(false);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      pushToast("Vault moved to the new location.", "success");
    },
    onError: (cause) => {
      pushToast(cause instanceof Error ? cause.message : String(cause), "error");
    },
  });

  const submitName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      pushToast("Name cannot be empty.", "error");
      return;
    }
    onNameChange(trimmed);
    setNameDraft(trimmed);
    pushToast("Name updated.", "success");
  };

  const settings = settingsQuery.data;

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
          Settings
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
          Your local workspace
        </h1>
        <p className="mt-1 text-sm text-muted">
          Everything here stays on your devices. No account, cloud, or external service.
        </p>
      </header>

      <section className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Profile</h2>
        </div>
        <form
          onSubmit={submitName}
          className="flex flex-col gap-2 border-t border-line px-5 py-4 sm:flex-row sm:items-center"
        >
          <label
            htmlFor="profile-name"
            className="shrink-0 text-xs font-medium text-ink sm:w-32"
          >
            Display name
          </label>
          <Input
            id="profile-name"
            value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value)}
            maxLength={40}
            placeholder="Your name"
            className="sm:ml-auto sm:w-72"
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={!nameDraft.trim() || nameDraft.trim() === name}
          >
            Save name
          </Button>
        </form>
      </section>

      {settingsQuery.isLoading ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8">
          <Spinner label="Loading settings…" />
        </div>
      ) : settingsQuery.error ? (
        <div className="rounded-2xl border border-danger/25 bg-danger/5 px-5 py-4 text-sm text-danger">
          {settingsQuery.error instanceof Error
            ? settingsQuery.error.message
            : String(settingsQuery.error)}
        </div>
      ) : settings ? (
        <>
          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">Appearance</h2>
              <p className="mt-1 text-xs text-muted">
                Choose the palette that fits your workspace.
              </p>
            </div>
            <div className="grid gap-2 border-t border-line px-5 py-4 sm:grid-cols-3">
              {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPreference(value)}
                  className={cn(
                    "relative flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-center text-xs font-medium transition",
                    preference === value
                      ? "border-accent/40 bg-accent-soft text-accent-strong"
                      : "border-line bg-canvas text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                  {preference === value ? (
                    <Check className="absolute right-3 h-3.5 w-3.5" />
                  ) : null}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
              <div>
                <div className="text-[13px] font-medium text-ink">Text size</div>
                <p className="mt-0.5 text-xs text-muted">
                  Scales the whole interface
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-surface-2 p-0.5">
                {FONT_SCALES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      setFontScale(option.value);
                      void applyFontScale(option.value);
                    }}
                    className={cn(
                      "rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition",
                      fontScale === option.value
                        ? "bg-surface text-ink shadow-sm"
                        : "text-faint hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">LAN synchronization</h2>
                  <SyncIndicator showWhenSynced />
                </div>
              </div>
              <Button
                variant={syncQuery.data?.enabled ? "secondary" : "primary"}
                size="sm"
                loading={lanSyncMutation.isPending}
                onClick={() => lanSyncMutation.mutate(!syncQuery.data?.enabled)}
              >
                {syncQuery.data?.enabled ? (
                  <>
                    <WifiOff className="h-3.5 w-3.5" />
                    Turn off
                  </>
                ) : (
                  <>
                    <Wifi className="h-3.5 w-3.5" />
                    Turn on
                  </>
                )}
              </Button>
            </div>

            {syncQuery.data ? (
              <div className="border-t border-line px-5 py-3">
                <p className="text-xs leading-5 text-muted">
                  {syncQuery.data.message}
                </p>
                <p className="mt-1 text-[10px] text-faint">
                  {syncQuery.data.lastSyncedAt
                    ? `Last synchronized ${formatBackupDate(syncQuery.data.lastSyncedAt)}`
                    : "Not synchronized yet"}
                </p>
              </div>
            ) : null}

            {!isMobile && pairingQuery.data ? (
              <div className="border-t border-line px-5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-ink">Pairing key</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={pairingToggleMutation.isPending}
                    onClick={() =>
                      pairingToggleMutation.mutate(!pairingQuery.data?.required)
                    }
                  >
                    {pairingQuery.data.required ? "Disable" : "Require"}
                  </Button>
                </div>
                {pairingQuery.data.required ? (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="font-mono text-lg font-semibold tracking-[0.3em] text-ink">
                      {pairingQuery.data.pin ?? "----"}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={regenerateKeyMutation.isPending}
                      onClick={() => regenerateKeyMutation.mutate()}
                    >
                      New key
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {isMobile ? (
              <div className="border-t border-line px-5 py-3">
                <div className="flex items-center gap-2">
                  <Input
                    value={pairingPin}
                    onChange={(event) =>
                      setPairingPin(event.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="4-digit key"
                    aria-label="Pairing key"
                    className="h-9 w-32 text-center font-mono tracking-[0.3em]"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={pairingPin.length !== 4}
                    loading={pairMutation.isPending}
                    onClick={() => pairMutation.mutate()}
                  >
                    Pair
                  </Button>
                </div>
                {pairingQuery.data && pairingQuery.data.pairedDevices > 0 ? (
                  <p className="mt-1.5 text-[10px] text-faint">Paired</p>
                ) : null}
              </div>
            ) : null}

            {conflictsQuery.data && conflictsQuery.data.length > 0 ? (
              <div className="border-t border-line">
                <div className="flex items-center justify-between gap-2 px-5 py-3">
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Concurrent edits preserved
                    </div>
                    <p className="mt-0.5 text-[10px] leading-4 text-faint">
                      Note conflicts are kept as separate Markdown copies. Other
                      records keep the newest version while the other edit stays in
                      this journal.
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={clearConflictsMutation.isPending}
                    onClick={() => clearConflictsMutation.mutate()}
                  >
                    Clear
                  </Button>
                </div>
                {conflictsQuery.data.map((conflict) => (
                  <div
                    key={conflict.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-[11px]"
                  >
                    <span className="font-medium capitalize text-ink">
                      {conflict.entityType}
                    </span>
                    <span className="font-mono text-[10px] text-faint">
                      revisions {conflict.localRevision} / {conflict.remoteRevision}
                    </span>
                    <span className="text-[10px] text-faint">
                      {formatBackupDate(conflict.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex justify-end border-t border-line bg-surface-2/30 px-5 py-2.5">
              <Button
                variant="ghost"
                size="sm"
                loading={syncNowMutation.isPending}
                onClick={() => syncNowMutation.mutate()}
              >
                Sync now
              </Button>
            </div>
          </section>

          {!isMobile ? (
            <section className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="px-5 py-4">
                <h2 className="text-sm font-semibold text-ink">Startup & tray</h2>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Growlog keeps running in the system tray so quick notes work from any
                  app. Closing the main window hides it instead of quitting.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
                <div>
                  <div className="text-xs font-medium text-ink">Launch at login</div>
                </div>
                <Button
                  variant={settings.autostartEnabled ? "secondary" : "primary"}
                  size="sm"
                  loading={autostartMutation.isPending}
                  onClick={() => autostartMutation.mutate(!settings.autostartEnabled)}
                >
                  {settings.autostartEnabled ? "Disable" : "Enable"}
                </Button>
              </div>
            </section>
          ) : null}

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">Markdown vault</h2>
              <p className="mt-1 text-xs leading-5 text-muted">
                Notes are ordinary <code className="font-mono text-[11px]">.md</code>{" "}
                files, editable in Obsidian, VS Code, or any text editor. The vault is
                separate from the application database.
              </p>
            </div>
            {!isMobile ? (
              <div className="border-t border-line px-5 py-4">
                <Field
                  label="Vault location"
                  hint="The current vault is moved to the new folder"
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={vaultPath}
                      onChange={(event) => setVaultPathValue(event.target.value)}
                      className="font-mono text-[12px]"
                      spellCheck={false}
                    />
                    <Button
                      variant="secondary"
                      type="button"
                      loading={vaultMutation.isPending}
                      onClick={() => {
                        if (!vaultPath.trim()) {
                          pushToast("Enter a folder path first.", "error");
                          return;
                        }
                        if (settings && vaultPath.trim() === settings.vaultPath) {
                          pushToast("That is the current vault location.", "info");
                          return;
                        }
                        setConfirmVault(true);
                      }}
                    >
                      <FolderOpen className="h-4 w-4" />
                      Change
                    </Button>
                  </div>
                </Field>
                <p className="mt-2 text-[11px] leading-5 text-faint">
                  Growlog moves the existing notes, attachments, and trash to the new
                  folder. Create a backup first if you want to keep a copy.
                </p>
              </div>
            ) : (
              <div className="border-t border-line px-5 py-4">
                <p className="text-xs leading-5 text-muted">
                  Android stores the Markdown vault in Growlog&apos;s private app
                  storage. Notes, folders, and attachments are synchronized with the
                  desktop vault automatically; the path is managed by Android.
                </p>
                <p className="mt-2 break-all font-mono text-[10px] text-faint">
                  {settings.vaultPath}
                </p>
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">Backup & restore</h2>
                <p className="mt-1 text-xs leading-5 text-muted">
                  A backup contains the database, Markdown files, attachments, and
                  trash. Backups are local ZIP files; nothing is uploaded.
                </p>
              </div>
              <Button
                variant="secondary"
                type="button"
                loading={backupMutation.isPending}
                onClick={() => backupMutation.mutate()}
              >
                <Archive className="h-4 w-4" />
                Create backup
              </Button>
            </div>
            <div className="border-t border-line">
              {backupsQuery.isLoading ? (
                <div className="px-5 py-4">
                  <Spinner label="Reading backups…" />
                </div>
              ) : backupsQuery.data && backupsQuery.data.length > 0 ? (
                backupsQuery.data.slice(0, 6).map((backup) => (
                  <div
                    key={backup.path}
                    className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 first:border-t-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-ink">
                        {backup.fileName}
                      </div>
                      <div className="mt-0.5 text-[10px] text-faint">
                        {formatBackupDate(backup.createdAt)} ·{" "}
                        {formatBytes(backup.sizeBytes)}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setRestoreTarget(backup)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteBackupTarget(backup)}
                      aria-label={`Delete ${backup.fileName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))
              ) : (
                <div className="px-5 py-4 text-xs text-faint">
                  No backups yet. Create one before making large changes.
                </div>
              )}
            </div>
            <div className="border-t border-line bg-surface-2/30 px-5 py-2.5 text-[10px] leading-4 text-faint">
              Restores are staged and applied after a restart. A safety backup is
              created automatically before restoring.
            </div>
          </section>

          {!isMobile ? (
            <section className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Global shortcuts</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Open Growlog or start a note from anywhere.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => {
                    void showCaptureWindow().catch((cause) =>
                      pushToast(String(cause), "error"),
                    );
                  }}
                >
                  <Command className="h-3.5 w-3.5" />
                  New quick note
                </Button>
              </div>
              <div className="grid border-t border-line sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <span className="text-xs text-muted">Open app</span>
                  <kbd className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-ink">
                    {settings.shortcut.openTrigger}
                  </kbd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 sm:border-l sm:border-t-0">
                  <span className="text-xs text-muted">New quick note</span>
                  <kbd className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-ink">
                    {settings.shortcut.trigger}
                  </kbd>
                </div>
              </div>
              <p className="border-t border-line px-5 py-2.5 text-[10px] text-faint">
                {settings.shortcut.registered
                  ? `Registered · ${settings.shortcut.mode}`
                  : settings.shortcut.message}
              </p>
              {!settings.shortcut.registered &&
              navigator.userAgent.includes("Linux") ? (
                <p className="border-t border-line px-5 py-2.5 text-[10px] leading-4 text-faint">
                  Wayland needs a desktop with the GlobalShortcuts portal
                  (GNOME 48+, KDE). On older GNOME/Wayland, sign in with X11 or
                  add a custom shortcut in the desktop settings.
                </p>
              ) : null}
            </section>
          ) : null}

          {!isMobile ? (
            <section className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="px-5 py-4">
                <h2 className="text-sm font-semibold text-ink">Spotlight search</h2>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Search notes, tasks, and pages from anywhere in Growlog.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
                <div>
                  <div className="text-xs font-medium text-ink">Search shortcut</div>
                  <p className="mt-0.5 text-[10px] text-faint">
                    Click the shortcut, then press a new combination.
                  </p>
                </div>
                <ShortcutRecorder
                  value={searchShortcut}
                  onChange={changeSearchShortcut}
                />
              </div>
            </section>
          ) : null}

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">Recurring tasks</h2>
                <p className="mt-1 max-w-xl text-xs leading-5 text-muted">
                  Daily, weekday, and weekly rules create independent occurrences.
                </p>
              </div>
              <Button variant="secondary" type="button" onClick={() => navigate("recurring")}>
                <Repeat className="h-4 w-4" />
                Manage rules
              </Button>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">About</h2>
              <p className="mt-1 text-xs leading-5 text-muted">
                Growlog is a local-first personal workspace. Your tasks, notes, and
                attachments stay on your devices; there is no account and no cloud.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2/40 px-5 py-3 text-[10px] text-faint">
              <span className="font-mono">
                {settings.platform}
                {settings.sessionType ? ` · ${settings.sessionType}` : ""}
              </span>
              <span className="font-mono">Growlog {settings.appVersion}</span>
            </div>
            <div className="border-t border-line px-5 py-3 text-center text-[11px] text-muted">
              Made with ❤️ by Pratham Kataria
            </div>
          </section>
        </>
      ) : null}

      <Dialog
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        title="Restore this backup?"
        description="The current database and vault will be replaced when Growlog restarts. A safety backup is created first."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRestoreTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={restoreMutation.isPending}
              onClick={() => restoreTarget && restoreMutation.mutate(restoreTarget)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore & restart
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs leading-5 text-muted">
          {restoreTarget
            ? `${restoreTarget.fileName} · ${formatBytes(restoreTarget.sizeBytes)}`
            : null}
          <br />
          Current notes and tasks are preserved in a safety backup before the
          restore is staged.
        </div>
      </Dialog>

      <Dialog
        open={confirmVault}
        onClose={() => {
          if (!vaultMutation.isPending) setConfirmVault(false);
        }}
        title="Move the vault?"
        description="Growlog will move the existing vault to the new folder and update the app to use it."
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setConfirmVault(false)}
              disabled={vaultMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={vaultMutation.isPending}
              onClick={() => vaultMutation.mutate()}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Move vault
            </Button>
          </>
        }
      >
        <div className="space-y-2 rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs leading-5 text-muted">
          <div>
            <span className="text-faint">From</span>
            <div className="break-all font-mono text-[11px] text-ink">
              {settings?.vaultPath}
            </div>
          </div>
          <div>
            <span className="text-faint">To</span>
            <div className="break-all font-mono text-[11px] text-ink">
              {vaultPath}
            </div>
          </div>
          <p className="text-[11px] text-faint">
            The target folder must be empty. Existing notes, attachments, and trash
            are moved with the vault.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(deleteBackupTarget)}
        onClose={() => setDeleteBackupTarget(null)}
        title="Delete this backup?"
        description="The ZIP file is removed from disk. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteBackupTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteBackupMutation.isPending}
              onClick={() =>
                deleteBackupTarget && deleteBackupMutation.mutate(deleteBackupTarget)
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete backup
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs text-muted">
          {deleteBackupTarget
            ? `${deleteBackupTarget.fileName} · ${formatBytes(deleteBackupTarget.sizeBytes)}`
            : null}
        </div>
      </Dialog>

      <p className="pb-2 text-center text-[11px] text-faint">
        Growlog · local-first by design
      </p>
    </div>
  );
}
