import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Maximize2,
  Minimize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  X,
} from "lucide-react";
import { openAppWindow } from "@/lib/api";
import { SyncIndicator } from "@/components/SyncIndicator";
import { cn } from "@/lib/utils";

export function WindowBar({
  sidebarOpen,
  onToggleSidebar,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}) {
  const [maximized, setMaximized] = useState(false);
  const appWindow = getCurrentWindow();
  const isPrimary = appWindow.label === "main";

  useEffect(() => {
    document.documentElement.classList.toggle("window-maximized", maximized);
  }, [maximized]);

  useEffect(() => {
    let active = true;
    void appWindow
      .isMaximized()
      .then((value) => active && setMaximized(value))
      .catch(() => undefined);
    const unlisten = appWindow.onResized(() => {
      void appWindow
        .isMaximized()
        .then((value) => active && setMaximized(value))
        .catch(() => undefined);
    });
    return () => {
      active = false;
      void unlisten.then((dispose) => dispose());
    };
  }, [appWindow]);

  const controls = [
    {
      label: "Minimize",
      icon: Minus,
      onClick: () =>
        void appWindow.minimize().catch(() => undefined),
      danger: false,
    },
    {
      label: maximized ? "Restore" : "Maximize",
      icon: maximized ? Minimize2 : Maximize2,
      onClick: () => {
        void appWindow
          .toggleMaximize()
          .then(() => appWindow.isMaximized())
          .then((value) => setMaximized(value))
          .catch(() => undefined);
      },
      danger: false,
    },
    {
      label: isPrimary ? "Hide Growlog to tray" : "Close window",
      icon: X,
      onClick: () => void appWindow.close().catch(() => undefined),
      danger: true,
    },
  ];

  return (
    <div
      data-tauri-drag-region
      onDoubleClick={() => {
        void appWindow
          .toggleMaximize()
          .then(() => appWindow.isMaximized())
          .then((value) => setMaximized(value))
          .catch(() => undefined);
      }}
      className="flex h-9 shrink-0 items-center justify-between border-b border-line/70 bg-surface/60 pl-1.5"
    >
      <div className="flex h-full items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? "Close sidebar" : "Open sidebar"}
          aria-pressed={sidebarOpen}
          title={`${sidebarOpen ? "Close" : "Open"} sidebar (Ctrl+B)`}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink"
        >
          {sidebarOpen ? (
            <PanelLeftClose className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void openAppWindow().catch(() => undefined)}
          aria-label="New window"
          title="New window"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span
          data-tauri-drag-region
          className="text-[10px] font-medium uppercase tracking-[0.18em] text-faint"
        >
          Growlog
        </span>
      </div>
      <div className="flex h-full items-stretch">
        <div className="flex items-center px-2">
          <SyncIndicator compact />
        </div>
        {controls.map(({ label, icon: Icon, onClick, danger }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className={cn(
              "flex w-10 items-center justify-center text-faint transition",
              danger
                ? "hover:bg-danger/15 hover:text-danger"
                : "hover:bg-surface-2 hover:text-ink",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
    </div>
  );
}
