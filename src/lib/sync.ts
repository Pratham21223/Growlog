import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type SyncSource = string;
export const TASKS_CHANGED_EVENT = "growlog:tasks-changed";

export function currentSyncSource(): SyncSource {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

export function isCurrentWindow(source: SyncSource | null) {
  return source === currentSyncSource();
}

export function notifyTasksChanged(source: SyncSource = currentSyncSource()) {
  void emit(TASKS_CHANGED_EVENT, { source }).catch(() => undefined);
}

export function listenForTaskChanges(
  handler: (source: SyncSource | null) => void,
): Promise<UnlistenFn> {
  return listen<{ source?: SyncSource }>(TASKS_CHANGED_EVENT, (event) => {
    handler(event.payload?.source ?? null);
  });
}
