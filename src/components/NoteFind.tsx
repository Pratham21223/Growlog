import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
  matchIndex: number;
}

const MAX_MATCHES = 500;
const MAX_BOXES = 400;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMatches(root: HTMLElement, query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const pattern = new RegExp(
    words.map(escapeRegExp).join("\\s+"),
    "gi",
  );

  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && ranges.length < MAX_MATCHES) {
    const text = node.nodeValue ?? "";
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match && ranges.length < MAX_MATCHES) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      ranges.push(range);
      match = pattern.exec(text);
    }
    node = walker.nextNode();
  }
  return ranges;
}

export function NoteFind({
  open,
  onClose,
  scrollRef,
  contentRef,
  seedQuery = "",
}: {
  open: boolean;
  onClose: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  seedQuery?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [active, setActive] = useState(0);
  const [boxes, setBoxes] = useState<HighlightBox[]>([]);

  useEffect(() => {
    if (!open) return;
    setQuery((current) => seedQuery.trim() || current);
    setRanges([]);
    setActive(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, seedQuery]);

  const collect = useCallback(() => {
    if (!open || !query.trim()) {
      setRanges([]);
      return;
    }
    const editor =
      contentRef.current?.querySelector<HTMLElement>(".ProseMirror") ??
      contentRef.current;
    if (!editor) {
      setRanges([]);
      return;
    }
    const next = findMatches(editor, query);
    setRanges(next);
    setActive((current) => Math.min(current, Math.max(next.length - 1, 0)));
  }, [contentRef, open, query]);

  useEffect(() => {
    collect();
    if (!open) return;
    const editor =
      contentRef.current?.querySelector<HTMLElement>(".ProseMirror") ??
      contentRef.current;
    if (!editor) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(collect);
    });
    observer.observe(editor, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [collect, contentRef, open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  const measure = useCallback(() => {
    if (!open) {
      setBoxes([]);
      return;
    }
    const next: HighlightBox[] = [];
    for (let index = 0; index < ranges.length; index += 1) {
      const rects = ranges[index].getClientRects();
      for (let rectIndex = 0; rectIndex < rects.length; rectIndex += 1) {
        if (next.length >= MAX_BOXES) break;
        const rect = rects[rectIndex];
        if (rect.width < 1 || rect.height < 1) continue;
        next.push({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          matchIndex: index,
        });
      }
      if (next.length >= MAX_BOXES) break;
    }
    setBoxes(next);
  }, [open, ranges]);

  useEffect(() => {
    measure();
    if (!open) return;
    const scroll = scrollRef.current;
    let frame = 0;
    const onViewportChange = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    };
    window.addEventListener("resize", onViewportChange);
    scroll?.addEventListener("scroll", onViewportChange, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onViewportChange);
      scroll?.removeEventListener("scroll", onViewportChange);
    };
  }, [measure, open, scrollRef]);

  useEffect(() => {
    if (!open || !ranges[active]) return;
    const range = ranges[active];
    const rect = range.getBoundingClientRect();
    const scroll = scrollRef.current;
    if (!scroll) return;
    const viewport = scroll.getBoundingClientRect();
    if (rect.top < viewport.top + 80) {
      scroll.scrollBy({
        top: rect.top - viewport.top - 110,
        behavior: "smooth",
      });
    } else if (rect.bottom > viewport.bottom - 40) {
      scroll.scrollBy({
        top: rect.bottom - viewport.bottom + 70,
        behavior: "smooth",
      });
    }
  }, [active, open, ranges, scrollRef]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, open]);

  if (!open) return null;

  const move = (direction: 1 | -1) => {
    if (ranges.length === 0) return;
    setActive(
      (current) => (current + direction + ranges.length) % ranges.length,
    );
  };

  return createPortal(
    <>
      <div className="pointer-events-none fixed inset-0 z-[75]">
        {boxes.map((box, index) => (
          <span
            key={`${box.matchIndex}-${index}`}
            className={cn(
              "absolute rounded-[2px]",
              box.matchIndex === active
                ? "bg-accent/35 ring-1 ring-accent/70"
                : "bg-accent/15",
            )}
            style={{
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
            }}
          />
        ))}
      </div>
      <div className="fixed right-3 top-[50px] z-[80] flex items-center gap-1 rounded-xl border border-line bg-surface px-2 py-1.5 shadow-[0_18px_45px_-18px_rgba(0,0,0,0.65)]">
        <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              move(event.shiftKey ? -1 : 1);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
          placeholder="Find in note"
          aria-label="Find in note"
          className="w-48 border-0 bg-transparent text-xs text-ink outline-none placeholder:text-faint"
        />
        <span className="min-w-10 text-center text-[10px] tabular-nums text-faint">
          {query.trim()
            ? `${ranges.length ? active + 1 : 0}/${ranges.length}`
            : ""}
        </span>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => move(-1)}
          disabled={ranges.length === 0}
          aria-label="Previous match"
          className="flex h-6 w-6 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-ink disabled:opacity-40"
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => move(1)}
          disabled={ranges.length === 0}
          aria-label="Next match"
          className="flex h-6 w-6 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-ink disabled:opacity-40"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
          aria-label="Close find"
          className="flex h-6 w-6 items-center justify-center rounded-md text-faint hover:bg-surface-2 hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </>,
    document.body,
  );
}
