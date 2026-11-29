import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";

interface Marker {
  element: HTMLElement;
  top: number;
  level: number;
  text: string;
}

const HEADING_SELECTOR = ".ProseMirror h1, .ProseMirror h2, .ProseMirror h3";

function markerWidth(level: number) {
  if (level <= 1) return 20;
  if (level === 2) return 14;
  return 9;
}

export function NoteScrollRail({
  scrollRef,
  contentRef,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [thumb, setThumb] = useState(0);

  const rebuild = useCallback(() => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content) return;

    const scrollRect = scroll.getBoundingClientRect();
    const next = Array.from(
      content.querySelectorAll<HTMLElement>(HEADING_SELECTOR),
    ).map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        element,
        top: rect.top - scrollRect.top + scroll.scrollTop,
        level: Number(element.tagName.slice(1)) || 3,
        text: element.textContent?.trim() || "Untitled section",
      };
    });

    setScrollable(scroll.scrollHeight - scroll.clientHeight > 12);
    setMarkers(next);
  }, [contentRef, scrollRef]);

  useEffect(() => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content) return;

    let frame = 0;
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(rebuild);
    };

    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(content, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(content);
    resizeObserver.observe(scroll);

    const onFonts = () => schedule();
    if (document.fonts) {
      void document.fonts.ready.then(onFonts).catch(() => undefined);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      resizeObserver.disconnect();
    };
  }, [contentRef, rebuild, scrollRef]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;

    const update = () => {
      const maxScroll = scroll.scrollHeight - scroll.clientHeight;
      setThumb(maxScroll > 0 ? scroll.scrollTop / maxScroll : 0);
      if (markers.length === 0) return;
      const cursor = scroll.scrollTop + 88;
      let next = 0;
      for (let index = 0; index < markers.length; index += 1) {
        if (markers[index].top <= cursor) next = index;
      }
      setActiveIndex(next);
    };

    update();
    scroll.addEventListener("scroll", update, { passive: true });
    return () => scroll.removeEventListener("scroll", update);
  }, [markers, scrollRef]);

  const scrollToMarker = (marker: Marker) => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    scroll.scrollTo({ top: Math.max(0, marker.top - 24), behavior: "smooth" });
  };

  const scrollToPointer = (clientY: number) => {
    const rail = railRef.current;
    const scroll = scrollRef.current;
    if (!rail || !scroll) return;
    const rect = rail.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const maxScroll = scroll.scrollHeight - scroll.clientHeight;
    scroll.scrollTo({ top: ratio * maxScroll, behavior: "auto" });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const rail = railRef.current;
    if (!rail) return;
    event.preventDefault();
    scrollToPointer(event.clientY);
    rail.setPointerCapture(event.pointerId);
    const onMove = (moveEvent: PointerEvent) => scrollToPointer(moveEvent.clientY);
    const onUp = () => {
      rail.releasePointerCapture(event.pointerId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!scrollable) return null;

  const maxScroll = Math.max(
    1,
    (scrollRef.current?.scrollHeight ?? 1) -
      (scrollRef.current?.clientHeight ?? 0),
  );

  return (
    <div
      ref={railRef}
      role="scrollbar"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(thumb * 100)}
      aria-label="Note outline"
      onPointerDown={onPointerDown}
      className="absolute inset-y-20 right-1 z-20 w-6 cursor-pointer touch-none select-none"
    >
      <span className="absolute inset-y-0 right-[9px] w-px bg-line/45" />
      {markers.length === 0 ? (
        <span
          className="absolute right-[6px] h-9 w-[6px] -translate-y-1/2 rounded-full bg-ink/25"
          style={{ top: `${Math.max(4, Math.min(96, thumb * 100))}%` }}
        />
      ) : (
        markers.map((marker, index) => {
          const ratio = Math.min(1, Math.max(0, marker.top / maxScroll));
          const active = index === activeIndex;
          return (
            <button
              key={`${marker.top}-${marker.level}-${marker.text}`}
              type="button"
              title={marker.text}
              aria-label={`Jump to ${marker.text}`}
              onClick={(event) => {
                event.stopPropagation();
                scrollToMarker(marker);
              }}
              onPointerDown={(event) => event.stopPropagation()}
              className={cn(
                "absolute right-[5px] h-[2.5px] -translate-y-1/2 rounded-full transition-[width,background-color,opacity]",
                active
                  ? "bg-accent-strong opacity-100"
                  : "bg-ink/30 opacity-80 hover:bg-ink/65",
              )}
              style={{
                top: `${Math.min(99, Math.max(1, ratio * 100))}%`,
                width: markerWidth(marker.level),
              }}
            />
          );
        })
      )}
    </div>
  );
}
