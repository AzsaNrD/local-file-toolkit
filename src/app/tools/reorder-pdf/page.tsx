"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { reorderPages } from "@/lib/pdf/reorder";
import { fromLoadError, type AppError } from "@/lib/errors";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { PageThumbnailGrid } from "@/components/PageThumbnailGrid";
import { ProgressBar } from "@/components/ProgressBar";
import { UndoButtons } from "@/components/UndoButtons";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useUndoable } from "@/hooks/useUndoable";
import { useUnsavedWork } from "@/hooks/useUnsavedWork";
import { PreviewPane } from "@/components/PagePreview";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("reorder-pdf")!;

const NO_PAGES: number[] = [];

export default function ReorderPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const run = useToolRun();
  const history = useUndoable(NO_PAGES, items.length > 0 && run.status !== "running" && run.status !== "success");
  const { value: order, restart: restartOrder } = history;

  const file = items[0]?.file ?? null;
  const isLoadingThumbnails = !!file && !loadError && (pageCount === null || thumbnails.length < pageCount);
  const isOriginalOrder = order.every((pageNumber, index) => pageNumber === index + 1);
  useUnsavedWork(isOriginalOrder ? null : order, run.status === "success");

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
      restartOrder(Array.from({ length: pdf.numPages }, (_, i) => i + 1));
      const rendered = await renderAllThumbnails(pdf);
      if (!cancelled) setThumbnails(rendered);
    })().catch((thrown) => {
      if (cancelled) return;
      setLoadError(fromLoadError(thrown));
    });
    return () => {
      cancelled = true;
    };
  }, [file, restartOrder]);

  function clearFile() {
    run.reset();
    setItems([]);
    setThumbnails([]);
    setPageCount(null);
    restartOrder(NO_PAGES);
    setLoadError(null);
  }

  async function handleRun() {
    if (!file) return;
    await run.run(async () => {
      const result = await reorderPages(file, order);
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
        note={t("Drag a page to a new spot, or use the arrows under it.")}
        toolbar={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={run.status === "running"}
              onClick={() => history.set((current) => [...current].reverse())}
            >
              <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />
              {t("Reverse order")}
            </Button>
            <UndoButtons history={history} disabled={run.status === "running"} />
          </>
        }
      >
        {isLoadingThumbnails ? (
          <ProgressBar progress={null} label={t("Rendering page previews...")} />
        ) : (
          <PageThumbnailGrid
            items={order.map((pageNumber) => ({ key: pageNumber, dataUrl: thumbnails[pageNumber - 1] }))}
            reorderable
            onReorder={(next) => history.set(() => next)}
            disabled={run.status === "running"}
          />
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
              restartOrder(NO_PAGES);
              setLoadError(null);
              setItems(files.slice(0, 1).map((f) => ({ id: crypto.randomUUID(), file: f })));
            }}
            disabled={run.status === "running"}
          />
          <FileList items={items} onRemove={clearFile} onClearAll={clearFile} disabled={run.status === "running"} />
        </div>
      </ToolStep>

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Rebuilding PDF...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button type="button" disabled={isOriginalOrder} hint={t("Drag a page to a new spot first.")} onClick={handleRun} className="self-start">
              {t("Save reordered PDF")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
