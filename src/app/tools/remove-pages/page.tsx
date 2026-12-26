"use client";

import { useEffect, useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { removePages } from "@/lib/pdf/remove-pages";
import { fromLoadError, type AppError } from "@/lib/errors";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { PagePickFields, PagePickGrid } from "@/components/PagePick";
import { ProgressBar } from "@/components/ProgressBar";
import { UndoButtons } from "@/components/UndoButtons";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { usePagePick } from "@/hooks/usePagePick";
import { useUnsavedWork } from "@/hooks/useUnsavedWork";
import { PreviewPane } from "@/components/PagePreview";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("remove-pages")!;

export default function RemovePagesPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const run = useToolRun();
  const pick = usePagePick(pageCount, "delete", items.length > 0 && run.status !== "running" && run.status !== "success");
  useUnsavedWork(pick.work, run.status === "success");

  const file = items[0]?.file ?? null;
  const isLoadingThumbnails = !!file && !loadError && (pageCount === null || thumbnails.length < pageCount);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    (async () => {
      // Dynamic import, not a top-level one (PRD 12.1.4): pdfjs-dist must
      // never be evaluated during SSR, only lazily in the browser.
      const { loadPdfForThumbnails, renderAllThumbnails } = await import("@/lib/pdf/thumbnails");
      const bytes = await file.arrayBuffer();
      const pdf = await loadPdfForThumbnails(bytes);
      if (cancelled) return;
      setPageCount(pdf.numPages);
      const rendered = await renderAllThumbnails(pdf);
      if (!cancelled) setThumbnails(rendered);
    })().catch((thrown) => {
      if (cancelled) return;
      setLoadError(fromLoadError(thrown));
    });
    return () => {
      cancelled = true;
    };
  }, [file]);

  function clearFile() {
    run.reset();
    setItems([]);
    setThumbnails([]);
    setPageCount(null);
    pick.clear();
    setLoadError(null);
  }

  const deletesAll = pick.pages.size > 0 && pick.kept.length === 0;
  const canRun = !!file && !isLoadingThumbnails && !pick.error && pick.deleted.length > 0 && !deletesAll;

  async function handleRun() {
    if (!file) return;
    await run.run(async () => {
      const result = await removePages(file, pick.deleted);
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  function handleReset() {
    clearFile();
    run.reset();
  }

  const preview =
    file && !loadError ? (
      <PreviewPane
        toolbar={<UndoButtons history={pick.history} disabled={run.status === "running"} />}
      >
        {isLoadingThumbnails ? (
          <ProgressBar progress={null} label={t("Rendering page previews...")} />
        ) : (
          <PagePickGrid pick={pick} thumbnails={thumbnails} disabled={run.status === "running"} />
        )}
      </PreviewPane>
    ) : undefined;

  if (run.status === "success") {
    return (
      <ToolShell tool={tool} preview={preview} previewLocked>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={file?.size}
            onEdit={run.reset}
            editLabel={t("Back to editing")}
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} preview={preview} error={loadError ?? (run.status === "error" ? run.error : null)}>
      <ToolStep title={t("File")}>
        <div className="flex flex-col gap-4">
          <FileDropzone
            accept={tool.accept}
            multiple={false}
            maxFiles={1}
            currentCount={items.length}
            onAccepted={(files) => {
              run.reset();
              setThumbnails([]);
              setPageCount(null);
              pick.clear();
              setLoadError(null);
              setItems(files.slice(0, 1).map((f) => ({ id: crypto.randomUUID(), file: f })));
            }}
            disabled={run.status === "running"}
          />
          <FileList items={items} onRemove={clearFile} onClearAll={clearFile} disabled={run.status === "running"} />
        </div>
      </ToolStep>

      {file && pageCount && !isLoadingThumbnails && (
        <ToolStep title={t("Choose pages")}>
          <PagePickFields pick={pick} pageCount={pageCount} disabled={run.status === "running"} />
        </ToolStep>
      )}

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Updating PDF...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button type="button" disabled={!canRun} hint={!file ? t("Add a PDF first.") : isLoadingThumbnails ? t("Loading page previews...") : pick.error ? t("Correct the page numbers first.") : deletesAll ? t("At least one page has to stay.") : pick.pages.size > 0 ? t("Every page is kept, so there is nothing to delete.") : t("Click the pages first.")} onClick={handleRun} className="self-start">
              {canRun ? t("Delete {deletedCount} page{s}", { deletedCount: pick.deleted.length, s: pick.deleted.length === 1 ? "" : "s" }) : t("Delete pages")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
