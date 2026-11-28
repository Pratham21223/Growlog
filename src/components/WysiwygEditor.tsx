import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { Crepe } from "@milkdown/crepe";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { editorViewCtx } from "@milkdown/kit/core";
import { insertImageCommand } from "@milkdown/kit/preset/commonmark";
import { callCommand } from "@milkdown/kit/utils";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./wysiwyg.css";
import { cn } from "@/lib/utils";

export interface WysiwygEditorHandle {
  insertImage: (src: string, alt?: string) => void;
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

function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const direct = Array.from(data.files).filter((file) =>
    file.type.startsWith("image/"),
  );
  if (direct.length > 0) return direct;
  return Array.from(data.items)
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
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

    const { get } = useEditor(
      (root) => {
        const crepe = new Crepe({
          root,
          defaultValue,
          features: {
            [Crepe.Feature.Latex]: false,
            [Crepe.Feature.AI]: false,
            [Crepe.Feature.TopBar]: false,
            [Crepe.Feature.ImageBlock]: Boolean(uploadRef.current),
          },
          featureConfigs: {
            [Crepe.Feature.BlockEdit]: {
              blockHandle: { getOffset: () => 14 },
            },
            [Crepe.Feature.Placeholder]: {
              text: placeholder ?? "Press / to insert blocks",
              mode: "block",
            },
            ...(uploadRef.current
              ? {
                  [Crepe.Feature.ImageBlock]: {
                    onUpload: (file: File) => uploadRef.current!(file),
                    proxyDomURL: (url: string) =>
                      resolveRef.current ? resolveRef.current(url) : url,
                    onImageLoadError: () => undefined,
                  },
                }
              : {}),
          },
        });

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
      const files = imageFiles(event.clipboardData);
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
        className={cn(
          "h-full",
          readOnly && "wysiwyg-readonly",
          className,
        )}
        onPasteCapture={handlePaste}
        onDropCapture={handleDrop}
      >
        <Milkdown />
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
