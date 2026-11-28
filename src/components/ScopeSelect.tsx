import { useMemo } from "react";
import { Folder } from "lucide-react";
import type { Scope } from "@/lib/api";
import { ScopeIcon } from "@/components/ScopeIcon";
import {
  SelectMenu,
  type SelectOption,
} from "@/components/SelectMenu";

export function ScopeSelect({
  scopes,
  value,
  onChange,
  disabled = false,
  align = "left",
  size = "md",
  className,
  ariaLabel = "Scope",
}: {
  scopes: Scope[];
  value: string;
  onChange: (scopeId: string) => void;
  disabled?: boolean;
  align?: "left" | "right";
  size?: "sm" | "md";
  className?: string;
  ariaLabel?: string;
}) {
  const options = useMemo<SelectOption[]>(() => {
    const iconSize = size === "sm" ? "h-5 w-5" : "h-6 w-6";
    return [
      {
        value: "",
        label: "Default",
        icon: (
          <span
            className={`flex ${iconSize} items-center justify-center rounded-md border border-dashed border-line-strong text-faint`}
          >
            <Folder className="h-3 w-3" />
          </span>
        ),
      },
      ...scopes.map((scope) => ({
        value: scope.id,
        label: scope.name,
        icon: (
          <ScopeIcon
            icon={scope.icon}
            color={scope.color}
            size="sm"
            className={`${iconSize} rounded-md`}
          />
        ),
      })),
    ];
  }, [scopes, size]);

  return (
    <SelectMenu
      value={value}
      options={options}
      onChange={onChange}
      disabled={disabled}
      size={size}
      align={align}
      className={className}
      ariaLabel={ariaLabel}
      placeholder="Default"
    />
  );
}
