import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";

/**
 * A persistent, draggable scrollbar for mobile. Android/iOS WebViews often
 * hide their native overlay scrollbars until the user is already scrolling;
 * this rail keeps the position visible on the right edge and can be dragged.
 */
export function MobileScrollRail({
  scrollRef,
}: {
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startY: number;
    startScroll: number;
    travel: number;
    maxScroll: number;
  } | null>(null);
  const [visible, setVisible] = useState(false);
  const [thumb, setThumb] = useState({ top: 0, height: 0 });

  useEffect(() => {
    const scroll = scrollRef.current;
    const rail = railRef.current;
    if (!scroll || !rail) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      const railHeight = rail.clientHeight;
      const maxScroll = scroll.scrollHeight - scroll.clientHeight;
      if (maxScroll <= 8 || railHeight <= 0) {
        setVisible(false);
        return;
      }
      const height = Math.min(
        railHeight,
        Math.max(34, (scroll.clientHeight / scroll.scrollHeight) * railHeight),
      );
      const travel = Math.max(1, railHeight - height);
      setThumb({
        top: (scroll.scrollTop / maxScroll) * travel,
        height,
      });
      setVisible(true);
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    schedule();
    scroll.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(scroll);
    if (scroll.firstElementChild) resize.observe(scroll.firstElementChild);
    const mutations = new MutationObserver(schedule);
    mutations.observe(scroll, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      window.cancelAnimationFrame(frame);
      scroll.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [scrollRef]);

  const updateFromPointer = (clientY: number) => {
    const scroll = scrollRef.current;
    const drag = dragRef.current;
    if (!scroll || !drag) return;
    const delta = clientY - drag.startY;
    const next =
      drag.startScroll + (delta / drag.travel) * drag.maxScroll;
    scroll.scrollTop = Math.min(drag.maxScroll, Math.max(0, next));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const scroll = scrollRef.current;
    const rail = railRef.current;
    if (!scroll || !rail) return;
    const maxScroll = scroll.scrollHeight - scroll.clientHeight;
    if (maxScroll <= 8) return;

    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0) return;
    const height = Math.max(
      34,
      (scroll.clientHeight / scroll.scrollHeight) * rect.height,
    );
    const travel = Math.max(1, rect.height - height);
    const ratio = Math.min(
      1,
      Math.max(
        0,
        (event.clientY - rect.top - height / 2) / travel,
      ),
    );
    scroll.scrollTop = ratio * maxScroll;
    dragRef.current = {
      startY: event.clientY,
      startScroll: scroll.scrollTop,
      travel,
      maxScroll,
    };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      ref={railRef}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (!dragRef.current) return;
        event.preventDefault();
        updateFromPointer(event.clientY);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => {
        dragRef.current = null;
      }}
      aria-hidden="true"
      className={cn(
        "fixed right-0 top-20 z-30 w-5 touch-none select-none md:hidden",
        visible ? "pointer-events-auto" : "pointer-events-none",
      )}
      style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div className="absolute inset-y-0 right-1 w-1.5 rounded-full bg-line/35">
        {visible ? (
          <div
            className="absolute right-0 w-1.5 rounded-full bg-line-strong shadow-[0_1px_6px_rgba(0,0,0,0.28)]"
            style={{ top: thumb.top, height: thumb.height }}
          />
        ) : null}
      </div>
    </div>
  );
}
