import { invoke } from "@tauri-apps/api/core";

export interface ShortcutStatus {
  mode: "portal" | "plugin" | "unavailable" | "pending";
  registered: boolean;
  openTrigger: string;
  trigger: string;
  searchTrigger: string;
  message: string;
}

export interface Scope {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  icon: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  archivedAt: string | null;
  taskCount: number;
  noteCount: number;
}

export interface ScopeInput {
  name: string;
  description?: string;
  color?: string;
  icon?: string;
}

export interface SettingsPayload {
  appVersion: string;
  appDataDir: string;
  dbPath: string;
  vaultPath: string;
  platform: string;
  sessionType: string | null;
  settings: Record<string, string>;
  shortcut: ShortcutStatus;
  autostartEnabled: boolean;
}

export interface Task {
  id: string;
  title: string;
  scopeId: string | null;
  scopeName: string | null;
  scopeColor: string | null;
  scopeIcon: string | null;
  originalScheduledDate: string;
  scheduledDate: string;
  completedAt: string | null;
  completedOn: string | null;
  recurrenceRuleId: string | null;
  priority: number;
  sortOrder: number | null;
  carryForwardDays: number;
  carried: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TodayStats {
  total: number;
  completed: number;
  pending: number;
  carried: number;
}

export interface TodayPayload {
  date: string;
  tasks: Task[];
  carried: Task[];
  completedToday: Task[];
  stats: TodayStats;
}

export interface TaskInput {
  title: string;
  scopeId?: string | null;
  scheduledDate?: string;
  priority?: number;
}

export interface DaySummary {
  date: string;
  total: number;
  completed: number;
  pending: number;
  carried: number;
}

export interface DayCount {
  date: string;
  completed: number;
}

export interface StreakStats {
  current: number;
  longest: number;
  totalActiveDays: number;
}

export interface WeeklyStats {
  completed: number;
  activeDays: number;
  scheduled: number;
  scheduledCompleted: number;
  completionRate: number;
  previousCompleted: number;
  previousActiveDays: number;
}

export interface MonthlyStats {
  completed: number;
  activeDays: number;
  bestDay: number;
  bestDayDate: string | null;
}

export interface ActivityPayload {
  rangeStart: string;
  rangeEnd: string;
  days: DayCount[];
  streaks: StreakStats;
  weekly: WeeklyStats;
  monthly: MonthlyStats;
}

export interface NoteSummary {
  id: string;
  title: string;
  scopeId: string | null;
  scopeName: string | null;
  scopeColor: string | null;
  scopeIcon: string | null;
  filePath: string;
  state: "active" | "archived" | "missing";
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  fileModifiedAt: number | null;
  pinned: boolean;
  lastViewedAt: string | null;
  snippet: string | null;
}

export interface NoteDetail {
  note: NoteSummary;
  body: string;
  fileModifiedAt: number | null;
  missing: boolean;
}

export interface Attachment {
  id: string;
  noteId: string;
  filePath: string;
  mimeType: string;
  byteSize: number;
  originalName: string | null;
  createdAt: string;
  markdown: string;
}

export interface BackupInfo {
  path: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

export interface RecurrenceRule {
  id: string;
  title: string;
  scopeId: string | null;
  scopeName: string | null;
  scopeColor: string | null;
  description: string;
  frequency: "daily" | "weekly";
  weekdays: number;
  startDate: string;
  endDate: string | null;
  isActive: boolean;
  generatedThrough: string | null;
  createdAt: string;
  updatedAt: string;
  occurrenceCount: number;
  pendingCount: number;
  nextDate: string | null;
  scheduleDescription: string;
}

export interface RecurrenceInput {
  title: string;
  scopeId?: string | null;
  description?: string;
  frequency: "daily" | "weekly";
  weekdays?: number;
  startDate: string;
  endDate?: string | null;
}

export function getSettings() {
  return invoke<SettingsPayload>("get_settings");
}

export function setSetting(key: string, value: string) {
  return invoke<void>("set_setting", { key, value });
}

export function setVaultPath(path: string) {
  return invoke<string>("set_vault_path", { path });
}

export function showCaptureWindow() {
  return invoke<void>("show_capture");
}

export function showMainWindow() {
  return invoke<void>("show_main");
}

export function showSpotlightWindow() {
  return invoke<void>("show_spotlight");
}

export function hideSpotlightWindow() {
  return invoke<void>("hide_spotlight");
}

export interface SystemApp {
  id: string;
  name: string;
  description: string;
  desktopPath: string;
}

export function searchSystemApps(query: string, limit = 8) {
  return invoke<SystemApp[]>("search_system_apps", { query, limit });
}

export function openSystemApp(desktopPath: string) {
  return invoke<void>("open_system_app", { desktopPath });
}

export function openMainRoute(route: string) {
  return invoke<void>("open_main_route", { route });
}

export function openAppWindow() {
  return invoke<void>("open_app_window");
}

export function hideStickyWindow() {
  return invoke<void>("hide_sticky_note");
}

export function getStickyPinned() {
  return invoke<boolean>("get_sticky_pinned");
}

export function setStickyPinned(pinned: boolean) {
  return invoke<boolean>("set_sticky_pinned", { pinned });
}

export function hideCaptureWindow() {
  return invoke<void>("hide_capture");
}

export function listScopes(includeArchived = false) {
  return invoke<Scope[]>("list_scopes", { includeArchived });
}

export function archiveScope(id: string, archived: boolean) {
  return invoke<Scope>("archive_scope", { id, archived });
}

export function createScope(input: ScopeInput) {
  return invoke<Scope>("create_scope", { input });
}

export function updateScope(id: string, input: ScopeInput) {
  return invoke<Scope>("update_scope", { id, input });
}

export function deleteScope(
  id: string,
  reassignTo: string | null,
  deleteNotes = false,
  deleteTasks = false,
) {
  return invoke<void>("delete_scope", {
    id,
    reassignTo,
    deleteNotes,
    deleteTasks,
  });
}

export interface ScopeExportInfo {
  path: string;
  fileName: string;
  sizeBytes: number;
  noteCount: number;
}

export function exportScopeZip(scopeId: string) {
  return invoke<ScopeExportInfo>("export_scope_zip", { scopeId });
}

export function getToday() {
  return invoke<TodayPayload>("get_today");
}

export function listTasksForDate(date: string) {
  return invoke<Task[]>("list_tasks_for_date", { date });
}

export function searchTasks(query: string, limit = 20) {
  return invoke<Task[]>("search_tasks", { query, limit });
}

export function listTasksRange(start: string, end: string) {
  return invoke<Task[]>("list_tasks_range", { start, end });
}

export function getCalendarRange(start: string, end: string) {
  return invoke<DaySummary[]>("get_calendar_range", { start, end });
}

export function createTask(input: TaskInput) {
  return invoke<Task>("create_task", { input });
}

export function updateTask(id: string, input: TaskInput) {
  return invoke<Task>("update_task", { id, input });
}

export function setTaskCompleted(id: string, completed: boolean) {
  return invoke<Task>("set_task_completed", { id, completed });
}

export function deleteTask(id: string) {
  return invoke<void>("delete_task", { id });
}

export function reorderTasks(ids: string[]) {
  return invoke<void>("reorder_tasks", { ids });
}

export function getActivity() {
  return invoke<ActivityPayload>("get_activity");
}

export function getActivityDay(date: string) {
  return invoke<Task[]>("get_activity_day", { date });
}

export function listRecurrenceRules() {
  return invoke<RecurrenceRule[]>("list_recurrence_rules");
}

export function createRecurrenceRule(input: RecurrenceInput) {
  return invoke<RecurrenceRule>("create_recurrence_rule", { input });
}

export function updateRecurrenceRule(id: string, input: RecurrenceInput) {
  return invoke<RecurrenceRule>("update_recurrence_rule", { id, input });
}

export function pauseRecurrenceRule(id: string) {
  return invoke<RecurrenceRule>("pause_recurrence_rule", { id });
}

export function resumeRecurrenceRule(id: string) {
  return invoke<RecurrenceRule>("resume_recurrence_rule", { id });
}

export function stopRecurrenceRule(id: string) {
  return invoke<RecurrenceRule>("stop_recurrence_rule", { id });
}

export function refreshSchedule() {
  return invoke<void>("refresh_schedule");
}

export function captureNote(input: {
  title: string;
  scopeId: string | null;
  body?: string;
}) {
  return invoke<NoteSummary>("capture_note", input);
}

export function listRecentNotes(limit = 5) {
  return invoke<NoteSummary[]>("list_recent_notes", { limit });
}

export function listNotesCreatedOn(date: string) {
  return invoke<NoteSummary[]>("list_notes_created_on", { date });
}

export function listNotesTouchedOn(date: string) {
  return invoke<NoteSummary[]>("list_notes_touched_on", { date });
}

export interface FolderImportResult {
  scope: Scope;
  imported: number;
  skipped: number;
}

export interface MarkdownImportResult {
  imported: number;
  skipped: number;
}

export function importMarkdownFolder(path: string) {
  return invoke<FolderImportResult>("import_markdown_folder", { path });
}

export function importMarkdownZipScope(path: string) {
  return invoke<FolderImportResult>("import_markdown_zip_scope", { path });
}

export function importMarkdownZipScopeData(input: {
  fileName: string;
  dataBase64: string;
}) {
  return invoke<FolderImportResult>("import_markdown_zip_scope_data", input);
}

export function importMarkdownZip(input: {
  fileName: string;
  dataBase64: string;
  scopeId: string | null;
}) {
  return invoke<MarkdownImportResult>("import_markdown_zip", input);
}

export function listNotes(input: {
  search?: string;
  scopeId?: string | null;
  includeArchived?: boolean;
}) {
  return invoke<NoteSummary[]>("list_notes", input);
}

export function createNote(input: {
  title: string;
  scopeId: string | null;
  body?: string;
}) {
  return invoke<NoteSummary>("create_note", input);
}

export function readNote(id: string) {
  return invoke<NoteDetail>("read_note", { id });
}

export function downloadNoteMarkdown(input: { title: string; body: string }) {
  return invoke<string>("download_note_markdown", input);
}

export function saveNote(input: {
  id: string;
  title: string;
  body: string;
  expectedModifiedAt: number | null;
  force?: boolean;
}) {
  return invoke<NoteDetail>("save_note", input);
}

export function moveNote(id: string, scopeId: string | null) {
  return invoke<NoteDetail>("move_note", { id, scopeId });
}

export function pinNote(id: string, pinned: boolean) {
  return invoke<NoteSummary>("set_note_pinned", { id, pinned });
}

export function archiveNote(id: string, archived: boolean) {
  return invoke<NoteSummary>("archive_note", { id, archived });
}

export function deleteNote(id: string) {
  return invoke<void>("delete_note", { id });
}

export function reconcileVault() {
  return invoke<number>("reconcile_vault");
}

export function saveAttachment(input: {
  noteId: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
}) {
  return invoke<Attachment>("save_attachment", input);
}

export function readNoteImage(noteId: string, source: string) {
  return invoke<string>("read_note_image", { noteId, source });
}

export function createBackup() {
  return invoke<BackupInfo>("create_backup");
}

export function listBackups() {
  return invoke<BackupInfo[]>("list_backups");
}

export function deleteBackup(path: string) {
  return invoke<void>("delete_backup", { path });
}

export function restoreBackup(path: string) {
  return invoke<string>("restore_backup", { path });
}

export function restartApp() {
  return invoke<void>("restart_app");
}

export function setAutostart(enabled: boolean) {
  return invoke<boolean>("set_autostart", { enabled });
}

export type SyncState = "synced" | "syncing" | "offline" | "error";

export interface SyncStatus {
  role: "server" | "client" | "disabled";
  state: SyncState;
  message: string;
  enabled: boolean;
  deviceId: string;
  serverName: string | null;
  address: string | null;
  port: number | null;
  peerName: string | null;
  lastSyncedAt: string | null;
  pendingChanges: number;
  conflicts: number;
  mobile: boolean;
}

export interface SyncConflictSummary {
  id: string;
  entityType: "scope" | "recurrence" | "task" | "note" | "attachment";
  entityId: string;
  localRevision: number;
  remoteRevision: number;
  createdAt: string;
}

export function getSyncStatus() {
  return invoke<SyncStatus>("get_sync_status");
}

export function setLanSyncEnabled(enabled: boolean) {
  return invoke<SyncStatus>("set_lan_sync_enabled", { enabled });
}

export function syncNow() {
  return invoke<void>("sync_now");
}

export function listSyncConflicts(limit = 20) {
  return invoke<SyncConflictSummary[]>("list_sync_conflicts", { limit });
}

export function clearSyncConflicts() {
  return invoke<number>("clear_sync_conflicts");
}

export function takePendingOpenNote() {
  return invoke<string | null>("take_pending_open_note");
}

