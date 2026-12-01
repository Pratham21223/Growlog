import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, RotateCcw, X } from "lucide-react";
import {
  formatImageZoom,
  zoomImageBy,
  zoomImageFromWheel,
} from "@/lib/imageZoom";
import { cn } from "@/lib/utils";

export interface ImageLightboxProps {
  src: string;
  alt?: string;
  onClose: () => void;
}

type LoadState = "loading" | "ready" | "error";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Full-window image viewer with zoom, pan, and keyboard support. Rendered in a
 * portal so the editor's scroll containers and transforms cannot clip it.
 */
export function ImageLightbox({ src, alt = "", onClose }: ImageLightboxProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [status, setStatus] = useState<LoadState>("loading");
  const [dragging, setDragging] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{
    pointerX: number;
    pointerY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);
  const wasDraggingRef = useRef(false);

  const reset = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 0);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
      previousFocus?.focus?.();
    };
  }, []);

  // React registers wheel listeners passively, so attach directly to stop the
  // app-wide Ctrl+wheel font-scale shortcut and zoom the image instead.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setScale((value) => zoomImageFromWheel(value, event.deltaY));
    };
    overlay.addEventListener("wheel", onWheel, { passive: false });
    return () => overlay.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (scale <= 1) setOffset({ x: 0, y: 0 });
  }, [scale]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setScale((value) => zoomImageBy(value, 1.25));
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setScale((value) => zoomImageBy(value, 0.8));
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        reset();
        return;
      }
      if (event.key === "Tab") {
        const overlay = overlayRef.current;
        if (!overlay) return;
        const focusable = Array.from(
          overlay.querySelectorAll<HTMLElement>(FOCUSABLE),
        ).filter((element) => element.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, reset]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || scale <= 1) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
      moved: false,
    };
    wasDraggingRef.current = false;
    setDragging(true);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.pointerX;
    const dy = event.clientY - drag.pointerY;
    if (!drag.moved && Math.hypot(dx, dy) > 3) {
      drag.moved = true;
      wasDraggingRef.current = true;
    }
    if (drag.moved) {
      setOffset({ x: drag.offsetX + dx, y: drag.offsetY + dy });
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }
  };

  const closeFromBackdrop = (event: React.MouseEvent) => {
    if (wasDraggingRef.current) {
      wasDraggingRef.current = false;
      return;
    }
    if (event.target === overlayRef.current || event.target === stageRef.current) {
      onClose();
    }
  };

  const toggleZoom = () => {
    if (scale > 1) {
      reset();
    } else {
      setScale(2);
    }
  };

  return createPortal(
    <div
      ref={overlayRef}
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={alt ? `Image preview: ${alt}` : "Image preview"}
      onClick={closeFromBackdrop}
    >
      <div className="image-lightbox-toolbar" onClick={(e) => e.stopPropagation()}>
        <p className="image-lightbox-title">{alt || "Image preview"}</p>
        <button
          ref={closeRef}
          type="button"
          className="image-lightbox-icon-button"
          aria-label="Close image preview"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div
        ref={stageRef}
        className={cn(
          "image-lightbox-stage",
          dragging && "image-lightbox-stage-dragging",
          scale > 1 && "image-lightbox-stage-zoomed",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {status === "loading" ? (
          <div className="image-lightbox-status" role="status">
            <span className="mermaid-preview-spinner" aria-hidden="true" />
            <span>Loading image…</span>
          </div>
        ) : null}
        {status === "error" ? (
          <div className="image-lightbox-status" role="alert">
            <span>The image could not be loaded.</span>
          </div>
        ) : null}
        <div
          className="image-lightbox-frame"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          }}
        >
          <img
            src={src}
            alt={alt}
            draggable={false}
            onLoad={() => setStatus("ready")}
            onError={() => setStatus("error")}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              toggleZoom();
            }}
          />
        </div>
      </div>

      <div className="image-lightbox-controls" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="image-lightbox-icon-button"
          aria-label="Zoom out"
          onClick={() => setScale((value) => zoomImageBy(value, 0.8))}
        >
          <Minus className="h-4 w-4" />
        </button>
        <span className="image-lightbox-zoom" aria-live="polite">
          {formatImageZoom(scale)}
        </span>
        <button
          type="button"
          className="image-lightbox-icon-button"
          aria-label="Zoom in"
          onClick={() => setScale((value) => zoomImageBy(value, 1.25))}
        >
          <Plus className="h-4 w-4" />
        </button>
        <span className="image-lightbox-divider" aria-hidden="true" />
        <button
          type="button"
          className="image-lightbox-icon-button"
          aria-label="Fit image to screen"
          onClick={reset}
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>

      <p className="image-lightbox-hint">
        Scroll to zoom · Drag to pan · Esc to close
      </p>
    </div>,
    document.body,
  );
}
