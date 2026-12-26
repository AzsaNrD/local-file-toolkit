"use client";

import { useEffect, useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { loadPdf } from "@/lib/pdf/load";
import { mergePdfs } from "@/lib/pdf/merge";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useT } from "@/hooks/useT";
import { translate } from "@/lib/i18n";

const tool = getToolBySlug("merge-pdf")!;

export default function MergePdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const run = useToolRun();

  // Best-effort page-count annotation per file (Section 10.4); a file that
  // fails to load here (encrypted/corrupt) surfaces its real error later,
  // when the user actually runs the merge.
  useEffect(() => {
    let cancelled = false;
    for (const item of items) {
      if (item.meta !== undefined) continue;
      item.file
        .arrayBuffer()
        .then((bytes) => loadPdf(bytes))
        .then((loaded) => {
          if (cancelled) return;
          const pageCount = loaded.ok ? loaded.doc.getPageCount() : 0;
          setItems((current) =>
            current.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    meta: loaded.ok
                      ? translate("{pageCount} page{s}", { pageCount, s: pageCount === 1 ? "" : "s" })
                      : loaded.error.code === "ENCRYPTED_PDF"
                        ? translate("password protected")
                        : translate("could not be read"),
                  }
                : row,
            ),
          );
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [items]);

  function handleAccepted(files: File[]) {
    if (run.status === "error") run.reset();
    setItems((current) => [
      ...current,
      ...files.map((file) => ({ id: crypto.randomUUID(), file })),
    ]);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  function handleReset() {
    setItems([]);
    run.reset();
  }

  const canMerge = items.length >= 2;
  const inputSizeBytes = items.reduce((sum, item) => sum + item.file.size, 0);

  async function handleMerge() {
    await run.run(async (setProgress) => {
      const result = await mergePdfs(
        items.map((item) => item.file),
        (done, total) => setProgress((done / total) * 100),
      );
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  if (run.status === "success") {
    return (
      <ToolShell tool={tool}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={inputSizeBytes}
            onEdit={run.reset}
            editLabel={t("Back to editing")}
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} error={run.status === "error" ? run.error : null}>
      <ToolStep title={t("Files")}>
        <div className="flex flex-col gap-4">
          <FileDropzone
            accept={tool.accept}
            multiple={tool.multiple}
            maxFiles={tool.maxFiles}
            currentCount={items.length}
            onAccepted={handleAccepted}
            disabled={run.status === "running"}
          />
          <FileList
            items={items}
            onRemove={handleRemove}
            onClearAll={() => {
              run.reset();
              setItems([]);
            }}
            reorderable
            onReorder={setItems}
            disabled={run.status === "running"}
          />
          {items.length === 1 && (
            <p className="text-sm text-danger">{t("Add at least one more PDF to merge.")}</p>
          )}
          {items.length >= 2 && (
            <p className="text-xs text-muted-foreground">
              {t("Bookmarks and form fields in the original files are not preserved in the merged PDF.")}
            </p>
          )}
        </div>
      </ToolStep>

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Merging PDFs...")} onCancel={run.cancel} />
        ) : (
          <Button type="button" disabled={!canMerge} hint={items.length === 0 ? t("Add at least 2 PDFs to merge.") : null} onClick={handleMerge} className="self-start">
            {items.length > 0 ? t("Merge {itemsCount} file{s}", { itemsCount: items.length, s: items.length === 1 ? "" : "s" }) : t("Merge PDFs")}
          </Button>
        )}
      </ToolAction>
    </ToolShell>
  );
}
