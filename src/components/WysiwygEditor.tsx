import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { Crepe } from "@milkdown/crepe";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { editorViewCtx } from "@milkdown/kit/core";
import { selectAll, toggleMark } from "@milkdown/kit/prose/commands";
import type { EditorView } from "@milkdown/kit/prose/view";
import { insertImageCommand } from "@milkdown/kit/preset/commonmark";
import { callCommand } from "@milkdown/kit/utils";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./wysiwyg.css";
import { callouts } from "@/lib/callouts";
import { CODE_BLOCK_LANGUAGES } from "@/lib/codeLanguages";
import {
  currentMermaidTheme,
  getCachedMermaidHtml,
  isMermaidLanguage,
  mermaidEmptyHtml,
  mermaidErrorHtml,
  mermaidLoadingHtml,
  readFontFamily,
  readGrowlogPalette,
  renderMermaid,
} from "@/lib/mermaid";
import { cn } from "@/lib/utils";
import { ImageLightbox } from "./ImageLightbox";

export interface WysiwygEditorHandle {
  insertImage: (src: string, alt?: string) => void;
  replaceImageSources: (sources: Record<string, string>) => boolean;
  focus: () => void;
}

export interface WysiwygEditorProps {
  defaultValue: string;
  resetKey: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  onUploadImage?: (file: File) => Promise<string>;
  resolveImage?: (source: string) => Promise<string>;
  onUploadError?: (message: string) => void;
  className?: string;
  readOnly?: boolean;
}

const IMAGE_FILE_PATTERN =
  /\.(apng|avif|bmp|cur|dib|gif|heic|heif|ico|jfif|jpe?g|jxl|pjpeg|pjp|png|svgz?|tiff?|webp)$/i;

function isImageFile(file: File) {
  return (
    file.type.startsWith("image/") || IMAGE_FILE_PATTERN.test(file.name)
  );
}

function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const direct = Array.from(data.files).filter(isImageFile);
  if (direct.length > 0) return direct;
  return Array.from(data.items)
    .filter((item) => {
      const file = item.getAsFile();
      return item.kind === "file" && file !== null && isImageFile(file);
    })
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
}

const DATA_IMAGE_PATTERN = /^data:(image\/[^;,]+)(;base64)?,(.*)$/s;

/**
 * Some WebKitGTK clipboard payloads expose a pasted screenshot only as a
 * `data:image/...` URL inside the HTML flavour. Turning those into files before
 * Crepe inserts anything keeps the final vault path in the same undo step as
 * the paste, instead of inserting a temporary URL and repairing it later.
 */
function dataUrlImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const sources = new Set<string>();
  const html = data.getData("text/html");
  if (html) {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    for (const image of parsed.querySelectorAll("img")) {
      const src = image.getAttribute("src") ?? "";
      if (src.startsWith("data:image/")) sources.add(src);
    }
  }
  const plain = data.getData("text/plain").trim();
  if (plain.startsWith("data:image/")) sources.add(plain);

  const files: File[] = [];
  for (const source of sources) {
    const match = DATA_IMAGE_PATTERN.exec(source);
    if (!match || !match[2]) continue;
    try {
      const binary = atob(match[3]);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const mime = match[1];
      const extension = mime.split("/")[1]?.split("+")[0] || "png";
      files.push(
        new File([bytes], `pasted-image-${files.length + 1}.${extension}`, {
          type: mime,
        }),
      );
    } catch {
      // Ignore malformed clipboard data and let the normal paste path handle it.
    }
  }
  return files;
}

type ApplyPreview = (value: string | HTMLElement | null) => void;

interface PendingMermaidPreview {
  language: string;
  code: string;
  timer: number;
}

const pendingMermaidPreviews = new Map<string, PendingMermaidPreview>();
const MERMAID_DEBOUNCE_MS = 180;

/**
 * Crepe calls `renderPreview` on every keystroke inside a code block. Rendering
 * Mermaid that often would queue diagrams for text the user has already moved
 * past, so coalesce updates per diagram and drop obviously superseded ones.
 */
function scheduleMermaidPreview(
  language: string,
  code: string,
  applyPreview: ApplyPreview,
) {
  for (const [key, pending] of pendingMermaidPreviews) {
    if (pending.language !== language) continue;
    // Typing usually produces a prefix/superset relationship. Dropping those
    // keeps one pending render per diagram without needing block identities.
    if (pending.code.startsWith(code) || code.startsWith(pending.code)) {
      window.clearTimeout(pending.timer);
      pendingMermaidPreviews.delete(key);
    }
  }

  // A diagram that has already rendered for this theme is reused until the
  // source changes. Apply it synchronously so reopening a note or toggling the
  // preview does not flash a loading state or wait for another Mermaid render.
  const cached = getCachedMermaidHtml(code, { theme: currentMermaidTheme() });
  if (cached) {
    applyPreview(cached);
    return;
  }

  applyPreview(mermaidLoadingHtml());

  const key = `${language}\u0000${code}`;
  const timer = window.setTimeout(() => {
    pendingMermaidPreviews.delete(key);
    const theme = currentMermaidTheme();
    void renderMermaid(code, {
      theme,
      palette: readGrowlogPalette(theme),
      fontFamily: readFontFamily(),
    }).then((result) => {
      if (result.error !== undefined) {
        applyPreview(mermaidErrorHtml(result.error));
      } else {
        applyPreview(result.html);
      }
    });
  }, MERMAID_DEBOUNCE_MS);

  pendingMermaidPreviews.set(key, { language, code, timer });
}

function renderCodeBlockPreview(
  language: string,
  content: string,
  applyPreview: ApplyPreview,
): string | null | undefined {
  if (!isMermaidLanguage(language)) return null;
  if (!content.trim()) return mermaidEmptyHtml();
  scheduleMermaidPreview(language, content, applyPreview);
  return undefined;
}

const EditorInner = forwardRef<WysiwygEditorHandle, WysiwygEditorProps>(
  function EditorInner(
    {
      defaultValue,
      resetKey,
      onChange,
      placeholder,
      onUploadImage,
      resolveImage,
      onUploadError,
      className,
      readOnly = false,
    },
    ref,
  ) {
    const onChangeRef = useRef(onChange);
    const uploadRef = useRef(onUploadImage);
    const resolveRef = useRef(resolveImage);
    const errorRef = useRef(onUploadError);
    const readOnlyRef = useRef(readOnly);
    const crepeRef = useRef<Crepe | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [previewImage, setPreviewImage] = useState<{
      src: string;
      alt: string;
    } | null>(null);

    useEffect(() => {
      onChangeRef.current = onChange;
    }, [onChange]);
    useEffect(() => {
      uploadRef.current = onUploadImage;
    }, [onUploadImage]);
    useEffect(() => {
      resolveRef.current = resolveImage;
    }, [resolveImage]);
    useEffect(() => {
      errorRef.current = onUploadError;
    }, [onUploadError]);
    useEffect(() => {
      readOnlyRef.current = readOnly;
      crepeRef.current?.setReadonly(readOnly);
    }, [readOnly]);

    useEffect(() => {
      setPreviewImage(null);
    }, [resetKey]);

    // Mermaid blocks should open in diagram preview by default. Crepe's code
    // block config has no per-language default, so auto-switch mermaid blocks
    // once when they appear. Mark blocks to avoid fighting the user's toggle.
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const autoPreviewMermaid = () => {
        const blocks = container.querySelectorAll<HTMLElement>(
          ".milkdown-code-block:not([data-mermaid-auto-preview])",
        );
        for (const block of blocks) {
          const language = block
            .querySelector("[data-language]")
            ?.getAttribute("data-language");
          if (!language || !isMermaidLanguage(language)) continue;
          block.setAttribute("data-mermaid-auto-preview", "true");
          const buttons = block.querySelectorAll<HTMLButtonElement>("button");
          for (const button of buttons) {
            const text = button.textContent?.trim() ?? "";
            if (text.includes("Preview diagram")) {
              button.click();
              break;
            }
          }
        }
      };

      autoPreviewMermaid();
      const observer = new MutationObserver(() => autoPreviewMermaid());
      observer.observe(container, { childList: true, subtree: true });
      return () => observer.disconnect();
    }, [resetKey]);

    // Images open in a full-window viewer. In read-only notes a single click is
    // enough; while editing, reserve single clicks for selection and use a
    // double-click so the resize/caption handles keep working.
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const openImage = (target: EventTarget | null) => {
        const image =
          target instanceof Element ? target.closest("img") : null;
        if (!(image instanceof HTMLImageElement)) return false;
        const src = image.currentSrc || image.src;
        if (!src) return false;
        setPreviewImage({ src, alt: image.alt || "" });
        return true;
      };

      const onClick = (event: MouseEvent) => {
        if (!readOnlyRef.current) return;
        if (!openImage(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
      };

      const onDoubleClick = (event: MouseEvent) => {
        if (!openImage(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
      };

      container.addEventListener("click", onClick, true);
      container.addEventListener("dblclick", onDoubleClick, true);
      return () => {
        container.removeEventListener("click", onClick, true);
        container.removeEventListener("dblclick", onDoubleClick, true);
      };
    }, []);

    const { get } = useEditor(
      (root) => {
        const crepe = new Crepe({
          root,
          defaultValue,
          features: {
            // Inline math and ```latex blocks use the KaTeX that Crepe already
            // bundles. Mermaid previews are chained through the same code block
            // preview hook, so both can live on one block type.
            [Crepe.Feature.Latex]: true,
            [Crepe.Feature.AI]: false,
            [Crepe.Feature.TopBar]: false,
            // Keep the upload feature enabled and route every upload through
            // the current React callback. Letting Milkdown fall back to its
            // default uploader creates temporary blob: URLs that cannot be
            // persisted or synchronized.
            [Crepe.Feature.ImageBlock]: true,
          },
          featureConfigs: {
            // Crepe's virtual cursor draws a second caret on top of the native
            // ProseMirror caret in WebKitGTK, so keep only the real one.
            [Crepe.Feature.Cursor]: { virtual: false },
            [Crepe.Feature.CodeMirror]: {
              languages: CODE_BLOCK_LANGUAGES,
              renderPreview: renderCodeBlockPreview,
              previewLabel: "Preview",
              previewLoading: mermaidLoadingHtml(),
              previewToggleText: (previewOnlyMode: boolean) =>
                previewOnlyMode ? "Edit source" : "Preview diagram",
            },
            [Crepe.Feature.BlockEdit]: {
              blockHandle: { getOffset: () => 14 },
            },
            [Crepe.Feature.Placeholder]: {
              text: placeholder ?? "Press / to insert blocks",
              mode: "block",
            },
            [Crepe.Feature.ImageBlock]: {
              onUpload: (file: File) => {
                const upload = uploadRef.current;
                if (!upload) {
                  return Promise.reject(
                    new Error("Image uploads are unavailable for this note."),
                  );
                }
                return upload(file);
              },
              proxyDomURL: (url: string) =>
                resolveRef.current ? resolveRef.current(url) : url,
              onImageLoadError: () => undefined,
              // Keep large screenshots from taking over the page. Images are
              // still opened at full size in the viewer, where zoom is explicit.
              maxWidth: 720,
              maxHeight: 560,
            },
          },
        });

        // GitHub-style callouts keep their literal `[!NOTE]` markdown marker
        // while the editor renders them as styled blocks.
        crepe.editor.use(callouts);


        crepe.setReadonly(readOnlyRef.current);
        crepeRef.current = crepe;
        crepe.on((listener) => {
          listener.markdownUpdated((_ctx, markdown, previous) => {
            if (markdown !== previous) onChangeRef.current(markdown);
          });
        });

        return crepe;
      },
      [resetKey],
    );

    // Typing a backtick over a selection toggles inline code, matching the
    // behavior people expect from Markdown editors.
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const onKeyDown = (event: KeyboardEvent) => {
        if (readOnlyRef.current) return;
        const target = event.target as HTMLElement | null;
        if (
          target?.closest(
            ".cm-editor, input, textarea, select, [contenteditable='false']",
          )
        ) {
          return;
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          event.key.toLowerCase() === "a"
        ) {
          const editor = get();
          if (!editor) return;
          event.preventDefault();
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            selectAll(view.state, view.dispatch);
            view.focus();
          });
          return;
        }
        if (
          event.key !== "`" ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey
        ) {
          return;
        }
        const editor = get();
        if (!editor) return;
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const { state } = view;
          if (state.selection.empty) return;
          const code = state.schema.marks.code;
          if (!code) return;
          event.preventDefault();
          toggleMark(code)(state, view.dispatch, view);
          view.focus();
        });
      };

      container.addEventListener("keydown", onKeyDown, true);
      return () => container.removeEventListener("keydown", onKeyDown, true);
    }, [get]);

    // Notion-style block reordering. Crepe's built-in handle uses native
    // HTML5 drag events, which are unreliable once the pointer leaves the
    // source block. This pointer-based layer keeps the drag alive on the
    // window, shows an insertion line, and moves the ProseMirror node on drop.
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      let activeCleanup: (() => void) | null = null;

      const directBlocks = (root: HTMLElement) =>
        Array.from(root.children).filter(
          (element): element is HTMLElement =>
            element instanceof HTMLElement &&
            !element.classList.contains("ProseMirror-widget") &&
            !element.classList.contains("ProseMirror-gapcursor") &&
            !element.classList.contains("block-drop-indicator"),
        );

      const findScrollParent = (element: HTMLElement) => {
        let parent = element.parentElement;
        while (parent) {
          const overflow = window.getComputedStyle(parent).overflowY;
          if (overflow === "auto" || overflow === "scroll") return parent;
          parent = parent.parentElement;
        }
        return null;
      };

      const moveBlock = (view: EditorView, from: number, to: number) => {
        const doc = view.state.doc;
        if (from < 0 || from >= doc.childCount) return;
        if (to === from || to === from + 1) return;

        let start = 0;
        for (let index = 0; index < from; index += 1) {
          start += doc.child(index).nodeSize;
        }
        const node = doc.child(from);
        let insertAt = 0;
        for (let index = 0; index < Math.min(to, doc.childCount); index += 1) {
          insertAt += doc.child(index).nodeSize;
        }
        if (to >= doc.childCount) insertAt = doc.content.size;
        if (insertAt > start) insertAt -= node.nodeSize;

        const transaction = view.state.tr
          .delete(start, start + node.nodeSize)
          .insert(insertAt, node);
        view.dispatch(transaction.scrollIntoView());
        view.focus();
      };

      const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0 || readOnlyRef.current) return;
        const target = event.target as HTMLElement | null;
        const handle = target?.closest(".milkdown-block-handle");
        if (!(handle instanceof HTMLElement) || !target) return;
        const operations = handle.querySelectorAll(".operation-item");
        const dragOperation = operations.item(operations.length - 1);
        if (!dragOperation || !dragOperation.contains(target)) return;

        event.preventDefault();
        event.stopPropagation();
        try {
          container.setPointerCapture(event.pointerId);
        } catch {
          // Pointer capture is best-effort; window listeners still handle the drag.
        }

        const editorRoot = container.querySelector(".ProseMirror");
        if (!(editorRoot instanceof HTMLElement)) return;
        let blocks = directBlocks(editorRoot);
        if (blocks.length === 0) return;

        const handleRect = handle.getBoundingClientRect();
        const probeY = handleRect.top + Math.min(12, handleRect.height / 2);
        let sourceIndex = blocks.findIndex((block) => {
          const rect = block.getBoundingClientRect();
          return probeY >= rect.top && probeY <= rect.bottom;
        });
        if (sourceIndex < 0) {
          sourceIndex = blocks.reduce((nearest, block, index) => {
            const rect = block.getBoundingClientRect();
            const distance = Math.abs(rect.top + rect.height / 2 - probeY);
            return distance < nearest.distance ? { index, distance } : nearest;
          }, { index: 0, distance: Number.POSITIVE_INFINITY }).index;
        }
        const source = blocks[sourceIndex];
        if (!source) return;

        const startX = event.clientX;
        const startY = event.clientY;
        const scroller = findScrollParent(editorRoot);
        let dragging = false;
        let lastX = event.clientX;
        let lastY = event.clientY;
        let targetIndex = sourceIndex;
        let indicator: HTMLDivElement | null = null;
        let scrollFrame = 0;

        const placeIndicator = () => {
          if (!indicator) return;
          blocks = directBlocks(editorRoot);
          const editorRect = editorRoot.getBoundingClientRect();
          const top =
            targetIndex < blocks.length
              ? blocks[targetIndex].getBoundingClientRect().top - 2
              : blocks.length > 0
                ? blocks[blocks.length - 1].getBoundingClientRect().bottom
                : editorRect.top;
          indicator.style.top = `${Math.round(top)}px`;
          indicator.style.left = `${Math.round(editorRect.left)}px`;
          indicator.style.width = `${Math.round(editorRect.width)}px`;
        };

        const updateTarget = (clientY: number) => {
          blocks = directBlocks(editorRoot);
          const index = blocks.findIndex((block) => {
            const rect = block.getBoundingClientRect();
            return clientY < rect.top + rect.height / 2;
          });
          targetIndex = index < 0 ? blocks.length : index;
          placeIndicator();
        };

        const autoScroll = () => {
          if (!dragging || !scroller) return;
          const rect = scroller.getBoundingClientRect();
          const edge = 52;
          if (lastY < rect.top + edge) {
            scroller.scrollTop = Math.max(0, scroller.scrollTop - 12);
            updateTarget(lastY);
          } else if (lastY > rect.bottom - edge) {
            scroller.scrollTop = Math.min(
              scroller.scrollHeight,
              scroller.scrollTop + 12,
            );
            updateTarget(lastY);
          }
          scrollFrame = window.requestAnimationFrame(autoScroll);
        };

        const cleanup = () => {
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", onPointerUp);
          window.removeEventListener("pointercancel", onPointerCancel);
          window.removeEventListener("keydown", onKeyDown, true);
          try {
            if (container.hasPointerCapture(event.pointerId)) {
              container.releasePointerCapture(event.pointerId);
            }
          } catch {
            // The pointer may already be released.
          }
          window.cancelAnimationFrame(scrollFrame);
          scrollFrame = 0;
          indicator?.remove();
          indicator = null;
          source.classList.remove("block-drag-source");
          document.body.style.userSelect = "";
          document.body.style.cursor = "";
          activeCleanup = null;
        };

        const finish = (commit: boolean) => {
          if (!dragging) {
            cleanup();
            return;
          }
          const from = sourceIndex;
          const to = targetIndex;
          cleanup();
          if (!commit) return;
          const editor = get();
          editor?.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            moveBlock(view, from, to);
          });
        };

        const onPointerMove = (moveEvent: PointerEvent) => {
          lastX = moveEvent.clientX;
          lastY = moveEvent.clientY;
          if (!dragging) {
            if (
              Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <
              4
            ) {
              return;
            }
            dragging = true;
            source.classList.add("block-drag-source");
            document.body.style.userSelect = "none";
            document.body.style.cursor = "grabbing";
            indicator = document.createElement("div");
            indicator.className = "block-drop-indicator";
            document.body.appendChild(indicator);
            scrollFrame = window.requestAnimationFrame(autoScroll);
          }
          moveEvent.preventDefault();
          updateTarget(lastY);
        };

        const isInsideEditor = () => {
          const editorRect = editorRoot.getBoundingClientRect();
          const boundary = scroller?.getBoundingClientRect() ?? editorRect;
          return (
            lastX >= editorRect.left - 48 &&
            lastX <= editorRect.right + 12 &&
            lastY >= boundary.top &&
            lastY <= boundary.bottom
          );
        };

        const onPointerUp = (event: PointerEvent) => {
          event.preventDefault();
          finish(isInsideEditor());
        };

        const onPointerCancel = () => finish(false);

        const onKeyDown = (keyEvent: KeyboardEvent) => {
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            finish(false);
          }
        };

        activeCleanup = cleanup;
        window.addEventListener("pointermove", onPointerMove, { passive: false });
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerCancel);
        window.addEventListener("keydown", onKeyDown, true);
      };

      const onDragStart = (event: globalThis.DragEvent) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest(".milkdown-block-handle")) {
          event.preventDefault();
          event.stopPropagation();
        }
      };

      container.addEventListener("pointerdown", onPointerDown, true);
      container.addEventListener("dragstart", onDragStart, true);

      return () => {
        activeCleanup?.();
        container.removeEventListener("pointerdown", onPointerDown, true);
        container.removeEventListener("dragstart", onDragStart, true);
      };
    }, [get]);

    const insertImage = (src: string, alt = "") => {
      const editor = get();
      if (!editor) return;
      editor.action(callCommand(insertImageCommand.key, { src, alt }));
      editor.action((ctx) => ctx.get(editorViewCtx).focus());
    };

    useImperativeHandle(
      ref,
      () => ({
        insertImage,
        replaceImageSources: (sources) => {
          const editor = get();
          if (!editor) return false;
          editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            let transaction = view.state.tr;
            view.state.doc.descendants((node, position) => {
              const src = node.attrs.src;
              if (
                (node.type.name === "image" ||
                  node.type.name === "image-block") &&
                typeof src === "string" &&
                sources[src]
              ) {
                transaction = transaction.setNodeAttribute(
                  position,
                  "src",
                  sources[src],
                );
              }
            });
            if (transaction.docChanged) {
              // This is only a storage URL swap for an image the user just
              // inserted, so it should not create an extra undo step.
              view.dispatch(transaction.setMeta("addToHistory", false));
            }
          });
          return true;
        },
        focus: () => {
          const editor = get();
          editor?.action((ctx) => ctx.get(editorViewCtx).focus());
        },
      }),
      [get],
    );

    const uploadFiles = async (files: File[]) => {
      const upload = uploadRef.current;
      if (!upload) return;
      for (const file of files) {
        try {
          const src = await upload(file);
          insertImage(src, file.name.replace(/\.[^.]+$/, ""));
        } catch (cause) {
          const message =
            cause instanceof Error
              ? cause.message
              : typeof cause === "string"
                ? cause
                : "Could not upload that image.";
          errorRef.current?.(message);
        }
      }
    };

    const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
      if (!uploadRef.current || readOnlyRef.current) return;
      const direct = imageFiles(event.clipboardData);
      const files =
        direct.length > 0 ? direct : dataUrlImageFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      void uploadFiles(files);
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
      if (!uploadRef.current || readOnlyRef.current) return;
      const files = imageFiles(event.dataTransfer);
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      void uploadFiles(files);
    };

    return (
      <div
        ref={containerRef}
        className={cn(
          "h-full",
          readOnly && "wysiwyg-readonly",
          className,
        )}
        onPasteCapture={handlePaste}
        onDropCapture={handleDrop}
      >
        <Milkdown />
        {previewImage ? (
          <ImageLightbox
            src={previewImage.src}
            alt={previewImage.alt}
            onClose={() => setPreviewImage(null)}
          />
        ) : null}
      </div>
    );
  },
);

export const WysiwygEditor = forwardRef<
  WysiwygEditorHandle,
  WysiwygEditorProps
>(function WysiwygEditor(props, ref) {
  return (
    <MilkdownProvider>
      <EditorInner {...props} ref={ref} />
    </MilkdownProvider>
  );
});
