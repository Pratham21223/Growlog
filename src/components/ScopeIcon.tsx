import {
  BookOpen,
  Brain,
  Braces,
  Code2,
  Cpu,
  Database,
  FlaskConical,
  Folder,
  Globe2,
  Layers,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const SCOPE_ICONS: { key: string; label: string; icon: LucideIcon }[] = [
  { key: "folder", label: "Folder", icon: Folder },
  { key: "code", label: "Code", icon: Code2 },
  { key: "terminal", label: "Terminal", icon: SquareTerminal },
  { key: "book", label: "Book", icon: BookOpen },
  { key: "braces", label: "Language", icon: Braces },
  { key: "cpu", label: "Systems", icon: Cpu },
  { key: "layers", label: "Layers", icon: Layers },
  { key: "flask", label: "Experiment", icon: FlaskConical },
  { key: "brain", label: "Concepts", icon: Brain },
  { key: "wrench", label: "Tools", icon: Wrench },
  { key: "globe", label: "Web", icon: Globe2 },
  { key: "database", label: "Data", icon: Database },
];

export const SCOPE_COLORS = [
  "#2e7d4f",
  "#2f6f9f",
  "#7c5bb5",
  "#b0603c",
  "#a0445f",
  "#8a7426",
  "#3f7f7a",
  "#5f6b7a",
  "#9a5b2e",
  "#566b3f",
];

const ICON_MAP = new Map(SCOPE_ICONS.map((item) => [item.key, item.icon]));

export function scopeIconComponent(key: string): LucideIcon {
  return ICON_MAP.get(key) ?? Folder;
}

export function ScopeIcon({
  icon,
  color,
  size = "md",
  className,
}: {
  icon: string;
  color: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const Icon = scopeIconComponent(icon);
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl",
        size === "sm" && "h-7 w-7",
        size === "md" && "h-9 w-9",
        size === "lg" && "h-11 w-11",
        className,
      )}
      style={{
        color,
        backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`,
      }}
    >
      <Icon
        className={cn(
          size === "sm" && "h-3.5 w-3.5",
          size === "md" && "h-[18px] w-[18px]",
          size === "lg" && "h-5 w-5",
        )}
        strokeWidth={1.9}
      />
    </span>
  );
}
