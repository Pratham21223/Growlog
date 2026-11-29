import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Runs instead of onChange, for entries such as "New scope…". */
  action?: () => void;
}

interface MenuPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
}

export function SelectMenu({
  value,
  options,
  onChange,
  placeholder = "Select…",
  disabled = false,
  size = "md",
  align = "left",
  className,
  menuClassName,
  ariaLabel,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  align?: "left" | "right";
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = options.find((option) => option.value === value);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = rect.width;
    const desiredLeft = align === "right" ? rect.right - width : rect.left;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, desiredLeft), maxLeft);
    const estimatedHeight = Math.min(Math.max(options.length, 1) * 44 + 12, 300);
    const openUp =
      rect.bottom + estimatedHeight + 8 > window.innerHeight &&
      rect.top > estimatedHeight + 8;
    setPosition({
      left,
      width,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
    });
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", closeOnOutside, true);
    return () => window.removeEventListener("pointerdown", closeOnOutside, true);
  }, [open, position]);

  useEffect(() => {
    if (!open || !position) return;
    const frame = window.requestAnimationFrame(() => {
      if (menuRef.current?.contains(document.activeElement)) return;
      optionRefs.current[selectedIndex]?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, position, selectedIndex]);

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  const choose = (option: SelectOption) => {
    if (option.disabled) return;
    if (option.action) {
      option.action();
      close(false);
      return;
    }
    onChange(option.value);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const items = Array.from(
        menu.querySelectorAll<HTMLButtonElement>(
          '[role="option"]:not([disabled])',
        ),
      );
      const currentIndex = items.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[Math.min(currentIndex < 0 ? 0 : currentIndex + 1, items.length - 1)]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[
          Math.max(currentIndex < 0 ? items.length - 1 : currentIndex - 1, 0)
        ]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab") {
        event.preventDefault();
        close();
      }
    };
    menu.addEventListener("keydown", onKeyDown, true);
    return () => menu.removeEventListener("keydown", onKeyDown, true);
  }, [open, position]);

  const triggerIcon = selected?.icon ?? null;

  return (
    <div className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={cn(
          "flex w-full items-center gap-2 rounded-xl border border-line bg-canvas text-left text-ink outline-none transition hover:border-line-strong focus:border-accent/60 disabled:cursor-not-allowed disabled:opacity-50",
          size === "md" ? "h-9 px-3 text-sm" : "h-7 px-2 text-[10px]",
          open && "border-accent/40 text-ink",
          !selected && "text-faint",
        )}
      >
        {triggerIcon ? (
          <span className="flex shrink-0 items-center justify-center">
            {triggerIcon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-faint transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label={ariaLabel}
              className={cn(
                "fixed z-[80] max-h-[300px] overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.55)]",
                menuClassName,
              )}
              style={{
                left: position.left,
                width: position.width,
                ...(position.bottom !== undefined
                  ? { bottom: position.bottom }
                  : { top: position.top }),
              }}
            >
              {options.length === 0 ? (
                <p className="px-3 py-2 text-[11px] text-faint">
                  No options available.
                </p>
              ) : null}
              {options.map((option, index) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value || `option-${index}`}
                    ref={(element) => {
                      optionRefs.current[index] = element;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    onClick={() => choose(option)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12px] transition hover:bg-surface-2 focus:bg-surface-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45",
                      isSelected ? "text-ink" : "text-muted",
                    )}
                  >
                    {option.icon ? (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                        {option.icon}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.description ? (
                        <span className="mt-0.5 block truncate text-[10px] text-faint">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-accent-strong" />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
