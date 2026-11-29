import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

export type SyncSource = "main" | "sticky";
export const TASKS_CHANGED_EVENT = "growlog:tasks-changed";

export function notifyTasksChanged(source: SyncSource) {
  void emit(TASKS_CHANGED_EVENT, { source }).catch(() => undefined);
}

export function listenForTaskChanges(
  handler: (source: SyncSource | null) => void,
): Promise<UnlistenFn> {
  return listen<{ source?: SyncSource }>(TASKS_CHANGED_EVENT, (event) => {
    handler(event.payload?.source ?? null);
  });
}
