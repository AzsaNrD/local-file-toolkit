"use client";

import { useEffect, useState } from "react";
import { RotateCcw, RotateCw } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { rotatePages } from "@/lib/pdf/rotate";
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

const tool = getToolBySlug("rotate-pdf")!;

const NO_TURNS: Record<number, number> = {};

export default function RotatePdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const run = useToolRun();
  const history = useUndoable(NO_TURNS, items.length > 0 && run.status !== "running" && run.status !== "success");
  const deltas = history.value;

  const file = items[0]?.file ?? null;
  const isLoadingThumbnails = !!file && !loadError && (pageCount === null || thumbnails.length < pageCount);
  const hasChanges = Object.values(deltas).some((delta) => delta % 360 !== 0);
  useUnsavedWork(hasChanges ? deltas : null, run.status === "success");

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
    history.restart(NO_TURNS);
    setLoadError(null);
  }

  function rotateOne(pageNumber: number, change: number) {
    history.set((current) => ({ ...current, [pageNumber]: (current[pageNumber] ?? 0) + change }));
  }

  function rotateAll(change: number) {
    if (!pageCount) return;
    history.set((current) => {
      const next = { ...current };
      for (let page = 1; page <= pageCount; page++) next[page] = (next[page] ?? 0) + change;
      return next;
    });
  }

  async function handleRun() {
    if (!file) return;
    await run.run(async () => {
      const result = await rotatePages(file, deltas);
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
        toolbar={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => rotateAll(-90)}>
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              {t("Rotate all left")}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => rotateAll(90)}>
              <RotateCw aria-hidden="true" className="h-4 w-4" />
              {t("Rotate all right")}
            </Button>
            <UndoButtons history={history} disabled={run.status === "running"} />
          </>
        }
      >
        {isLoadingThumbnails ? (
          <ProgressBar progress={null} label={t("Rendering page previews...")} />
        ) : (
          <PageThumbnailGrid
            items={thumbnails.map((dataUrl, i) => ({ key: i + 1, dataUrl }))}
            rotation={(key) => deltas[key] ?? 0}
            renderActions={(key) => (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("Rotate page {page} left", { page: key })}
                  onClick={() => rotateOne(key, -90)}
                  className="w-11 px-0"
                >
                  <RotateCcw aria-hidden="true" className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("Rotate page {page} right", { page: key })}
                  onClick={() => rotateOne(key, 90)}
                  className="w-11 px-0"
                >
                  <RotateCw aria-hidden="true" className="h-4 w-4" />
                </Button>
              </>
            )}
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
              history.restart(NO_TURNS);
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
          <ProgressBar progress={run.progress} label={t("Applying rotation...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button type="button" disabled={!hasChanges} hint={t("Rotate a page first.")} onClick={handleRun} className="self-start">
              {t("Save rotated PDF")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
