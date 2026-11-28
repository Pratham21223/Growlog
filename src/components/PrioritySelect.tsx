import { SelectMenu } from "@/components/SelectMenu";
import { PRIORITY_COLORS, PRIORITY_LABELS } from "@/lib/priorities";

export function PrioritySelect({
  value,
  onChange,
  size = "md",
  className,
}: {
  value: number;
  onChange: (value: number) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <SelectMenu
      value={String(value)}
      onChange={(next) => onChange(Number(next))}
      size={size}
      className={className}
      ariaLabel="Task priority"
      options={[0, 1, 2, 3].map((priority) => ({
        value: String(priority),
        label: PRIORITY_LABELS[priority],
        icon:
          priority === 0 ? undefined : (
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: PRIORITY_COLORS[priority] }}
            />
          ),
      }))}
    />
  );
}
