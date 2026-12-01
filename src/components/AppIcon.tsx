import { useEffect, useState } from "react";
import {
  AppWindow,
  Bluetooth,
  Briefcase,
  Code2,
  Gamepad2,
  Globe,
  GraduationCap,
  Palette,
  Play,
  Settings,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { SystemApp } from "@/lib/api";
import { cn } from "@/lib/utils";

function categoryIcon(app: Pick<SystemApp, "categories" | "name">): LucideIcon {
  const categories = app.categories.toLowerCase();
  const name = app.name.toLowerCase();
  if (name.includes("bluetooth") || categories.includes("bluetooth")) {
    return Bluetooth;
  }
  if (name.includes("terminal") || categories.includes("terminal")) {
    return SquareTerminal;
  }
  if (categories.includes("development") || categories.includes("ide")) {
    return Code2;
  }
  if (
    categories.includes("network") ||
    categories.includes("webbrowser") ||
    categories.includes("internet")
  ) {
    return Globe;
  }
  if (categories.includes("audiovideo") || categories.includes("player")) {
    return Play;
  }
  if (categories.includes("graphics") || categories.includes("photography")) {
    return Palette;
  }
  if (categories.includes("office")) {
    return Briefcase;
  }
  if (categories.includes("game")) {
    return Gamepad2;
  }
  if (categories.includes("education")) {
    return GraduationCap;
  }
  if (categories.includes("utility") || categories.includes("filesystem")) {
    return Wrench;
  }
  if (categories.includes("settings") || categories.includes("system")) {
    return Settings;
  }
  return AppWindow;
}

export function AppIcon({
  app,
  className,
  fallbackClassName,
}: {
  app: Pick<SystemApp, "icon" | "categories" | "name">;
  className?: string;
  fallbackClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [app.icon]);

  if (app.icon && !failed) {
    return (
      <img
        src={app.icon}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
        className={cn("h-full w-full object-contain", className)}
      />
    );
  }

  const Icon = categoryIcon(app);
  return (
    <Icon
      className={cn("h-[18px] w-[18px]", fallbackClassName)}
      strokeWidth={1.8}
    />
  );
}
