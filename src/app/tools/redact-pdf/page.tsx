"use client";

import { useState } from "react";
import { ShieldAlert, X } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { redactPdf, type RedactBox } from "@/lib/pdf/redact";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { RedactOverlay } from "@/components/RedactOverlay";
import { ProgressBar } from "@/components/ProgressBar";
import { UndoButtons } from "@/components/UndoButtons";
import { FindAndCover } from "@/components/FindAndCover";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useToolRun } from "@/hooks/useToolRun";
import { useUndoable } from "@/hooks/useUndoable";
import { useUnsavedWork } from "@/hooks/useUnsavedWork";
import { usePdfPagePreview } from "@/hooks/usePdfPagePreview";
import { useStoredState } from "@/hooks/useStoredState";
import { PageImage, Pager, PreviewPane } from "@/components/PagePreview";
import { useT } from "@/hooks/useT";
import { msg } from "@/lib/i18n";

const tool = getToolBySlug("redact-pdf")!;

type BoxesByPage = Record<number, RedactBox[]>;
const NO_BOXES: BoxesByPage = {};

const QUALITY_OPTIONS = [
  { value: "150", label: msg("Standard (150 dpi)") },
  { value: "200", label: msg("Sharper (200 dpi, larger file)") },
  { value: "110", label: msg("Smaller file (110 dpi)") },
];

export default function RedactPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [page, setPage] = useState(1);
  const [dpi, setDpi] = useStoredState("redact-pdf.dpi", "150", (value): value is string =>
    QUALITY_OPTIONS.some((option) => option.value === value),
  );
  const run = useToolRun();

  const file = items[0]?.file ?? null;
  const history = useUndoable<BoxesByPage>(NO_BOXES, !!file && run.status !== "running" && run.status !== "success");
  const boxes = history.value;
  const shown = usePdfPagePreview(file, page);
  const pageCount = shown.pageCount ?? 0;

  const totalBoxes = Object.values(boxes).reduce((sum, list) => sum + list.length, 0);
  const pagesWithBoxes = Object.keys(boxes).filter((key) => boxes[Number(key)].length > 0).length;
  const current = boxes[page] ?? [];
  useUnsavedWork(totalBoxes > 0 ? boxes : null, run.status === "success");

  function clearFile() {
    run.reset();
    setItems([]);
    setPage(1);
    history.restart(NO_BOXES);
  }

  function removeBox(index: number) {
    history.set((all) => ({ ...all, [page]: (all[page] ?? []).filter((_, i) => i !== index) }));
  }

  function addFound(found: BoxesByPage) {
    history.set((all) => {
      const next = { ...all };
      for (const [key, added] of Object.entries(found)) {
        const existing = all[Number(key)] ?? [];
        const same = (a: RedactBox, b: RedactBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
        next[Number(key)] = [...existing, ...added.filter((box) => !existing.some((other) => same(box, other)))];
      }
      return next;
    });
    if (!found[page]) setPage(Math.min(...Object.keys(found).map(Number)));
  }

  async function handleRun() {
    if (!file) return;
    await run.run(async (setProgress) => {
      const result = await redactPdf(file, boxes, { dpi: Number(dpi) }, (done, total) =>
        setProgress((done / total) * 100),
      );
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  const busy = run.status === "running";
  const preview = file ? (
    <PreviewPane
      toolbar={
        <>
          <Pager page={page} pageCount={pageCount} onPage={setPage} disabled={busy} />
          <UndoButtons history={history} disabled={busy} />
        </>
      }
      note={t("Drag on the page to draw a black box.")}
    >
      <PageImage url={shown.url} alt={t("Page {page}", { page })} loading={shown.loading} failed={shown.failed}>
        <RedactOverlay
          boxes={current}
          disabled={busy || shown.loading || run.status === "success"}
          onAdd={(box) => history.set((all) => ({ ...all, [page]: [...(all[page] ?? []), box] }))}
        />
      </PageImage>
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
            onReset={clearFile}
          />
        </ToolStep>
      </ToolShell>
    );
  }


  return (
    <ToolShell tool={tool} preview={preview} error={run.status === "error" ? run.error : null}>
      <ToolStep title={t("File")}>
        <div className="flex flex-col gap-4">
          <FileDropzone
            accept={tool.accept}
            multiple={false}
            maxFiles={1}
            currentCount={items.length}
            onAccepted={(files) => {
              run.reset();
              setPage(1);
              history.restart(NO_BOXES);
              setItems(files.slice(0, 1).map((f) => ({ id: crypto.randomUUID(), file: f })));
            }}
            disabled={busy}
          />
          <FileList items={items} onRemove={clearFile} onClearAll={clearFile} disabled={busy} />
        </div>
      </ToolStep>

      {file && (
        <ToolStep title={t("Cover what must go")}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <p>
                {t("Pages with a black box are turned into pictures, so the covered words are really gone, not just hidden. Those pages can no longer be searched or selected. Pages without a box are left as they are.")}
              </p>
            </div>

            <FindAndCover key={items[0].id} file={file} disabled={busy} onFound={addFound} />



            {current.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label={t("Boxes on page {page}", { page })}>
                {current.map((_, index) => (
                  <li
                    key={index}
                    className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-1"
                  >
                    <span className="font-mono text-sm text-foreground">{t("Box {value}", { value: index + 1 })}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={t("Remove box {value} on page {page}", { value: index + 1, page })}
                      onClick={() => removeBox(index)}
                    >
                      <X aria-hidden="true" className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <Select
              label={t("Quality of redacted pages")}
              options={QUALITY_OPTIONS}
              value={dpi}
              disabled={busy}
              onChange={(event) => setDpi(event.target.value)}
            />
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {busy ? (
          <ProgressBar progress={run.progress} label={t("Drawing and flattening pages...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button type="button" disabled={totalBoxes === 0} hint={t("Draw a box over what to cover first.")} onClick={handleRun} className="self-start">
              {totalBoxes === 0
                ? t("Draw a box to redact")
                : t("Redact {totalBoxes} area{s} on {pagesWithBoxes} page{s2}", { totalBoxes, s: totalBoxes === 1 ? "" : "s", pagesWithBoxes, s2: pagesWithBoxes === 1 ? "" : "s" })}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
