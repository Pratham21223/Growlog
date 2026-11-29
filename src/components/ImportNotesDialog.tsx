import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileArchive, FileText, Upload, X } from "lucide-react";
import { importMarkdownFiles } from "@/lib/markdownImport";
import { useToast } from "@/lib/toast";
import { Button, Dialog, Field } from "@/components/ui";
import { ScopeSelect } from "@/components/ScopeSelect";
import { importMarkdownZip, type Scope } from "@/lib/api";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const MARKDOWN_NAME = /\.(md|markdown)$/i;
const ZIP_NAME = /\.zip$/i;

function isMarkdownFile(file: File) {
  return MARKDOWN_NAME.test(file.name);
}

function isZipFile(file: File) {
  return ZIP_NAME.test(file.name);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read that file."));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read that file."));
        return;
      }
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function ImportNotesDialog({
  open,
  onClose,
  scopes,
  defaultScope,
}: {
  open: boolean;
  onClose: () => void;
  scopes: Scope[];
  defaultScope: string;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [scopeId, setScopeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  useEffect(() => {
    if (!open) return;
    setFiles([]);
    setScopeId(
      defaultScope === "all" || defaultScope === "unscoped" ? "" : defaultScope,
    );
    setError(null);
  }, [defaultScope, open]);

  const mutation = useMutation({
    onMutate: () => setError(null),
    mutationFn: async () => {
      let imported = 0;
      let skipped = 0;
      const markdownFiles = files.filter(isMarkdownFile);
      if (markdownFiles.length > 0) {
        const payload = await Promise.all(
          markdownFiles.map(async (file) => ({
            name: file.name,
            text: await file.text(),
          })),
        );
        imported += await importMarkdownFiles(payload, scopeId || null);
      }
      for (const file of files.filter(isZipFile)) {
        const result = await importMarkdownZip({
          fileName: file.name,
          dataBase64: await fileToBase64(file),
          scopeId: scopeId || null,
        });
        imported += result.imported;
        skipped += result.skipped;
      }
      return { imported, skipped };
    },
    onSuccess: ({ imported, skipped }) => {
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["scopes"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      if (imported === 0) {
        setError(
          `No new Markdown notes were imported${
            skipped > 0 ? ` (${skipped} skipped)` : ""
          }.`,
        );
        return;
      }
      pushToast(
        `Imported ${imported} ${imported === 1 ? "note" : "notes"}${
          skipped > 0 ? ` · ${skipped} skipped` : ""
        }.`,
        "success",
      );
      onClose();
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Import notes"
      description="Add Markdown files or ZIP archives to a scope. Growlog extracts ZIP archives and imports every .md and .markdown file inside, keeping titles from frontmatter when present."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="button"
            loading={mutation.isPending}
            disabled={files.length === 0}
            onClick={() => mutation.mutate()}
          >
            Import {files.length > 0 ? files.length : ""}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-6 text-center transition hover:border-accent/40 hover:bg-accent-soft/20">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-2 text-muted">
            <Upload className="h-4 w-4" />
          </span>
          <span className="text-xs font-medium text-ink">
            Choose Markdown or ZIP files
          </span>
          <span className="text-[10px] text-faint">
            Select .md files, or a .zip archive containing Markdown notes.
          </span>
          <input
            type="file"
            multiple
            accept=".md,.markdown,.zip,text/markdown,application/zip"
            className="hidden"
            onChange={(event) => {
              const selected = Array.from(event.target.files ?? []).filter(
                (file) => isMarkdownFile(file) || isZipFile(file),
              );
              setFiles(selected);
              setError(
                selected.length === 0
                  ? "Choose at least one .md, .markdown, or .zip file."
                  : null,
              );
              event.target.value = "";
            }}
          />
        </label>

        {files.length > 0 ? (
          <ul className="max-h-44 overflow-y-auto rounded-xl border border-line bg-canvas">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className="flex items-center gap-2 border-t border-line px-3 py-2 first:border-t-0"
              >
                {isZipFile(file) ? (
                  <FileArchive className="h-3.5 w-3.5 shrink-0 text-faint" />
                ) : (
                  <FileText className="h-3.5 w-3.5 shrink-0 text-faint" />
                )}
                <span className="min-w-0 flex-1 truncate text-[11px] text-ink">
                  {file.name}
                </span>
                <span className="shrink-0 text-[10px] text-faint">
                  {formatBytes(file.size)}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  onClick={() =>
                    setFiles((current) =>
                      current.filter((_, item) => item !== index),
                    )
                  }
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint hover:bg-surface-2 hover:text-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <Field label="Scope">
          <ScopeSelect
            scopes={scopes}
            value={scopeId}
            onChange={setScopeId}
            ariaLabel="Import scope"
          />
        </Field>

        {error ? (
          <p className="rounded-xl border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
