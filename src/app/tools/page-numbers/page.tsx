"use client";

import { useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { addPageNumbers } from "@/lib/pdf/page-numbers";
import type { PageAnchorPosition } from "@/lib/pdf/layout";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ResultPanel } from "@/components/ResultPanel";
import { ProgressBar } from "@/components/ProgressBar";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useStoredState, isHexColor, oneOf } from "@/hooks/useStoredState";
import { PageImage, Pager, PreviewPane } from "@/components/PagePreview";
import { useResultPreview } from "@/hooks/useResultPreview";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("page-numbers")!;

const POSITION_OPTIONS: { value: PageAnchorPosition; label: Msg }[] = [
  { value: "bottom-center", label: msg("Bottom center") },
  { value: "bottom-left", label: msg("Bottom left") },
  { value: "bottom-right", label: msg("Bottom right") },
  { value: "top-center", label: msg("Top center") },
  { value: "top-left", label: msg("Top left") },
  { value: "top-right", label: msg("Top right") },
];

export default function PageNumbersPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [position, setPosition] = useStoredState<PageAnchorPosition>("page-numbers.position", "bottom-center", oneOf(POSITION_OPTIONS.map((option) => option.value)));
  const [format, setFormat] = useStoredState("page-numbers.format", "{n}");
  const [fontSize, setFontSize] = useStoredState("page-numbers.size", 12);
  const [color, setColor] = useStoredState("page-numbers.color", "#000000", isHexColor);
  const [startAt, setStartAt] = useStoredState("page-numbers.start", 1);
  const [skipFirstPage, setSkipFirstPage] = useStoredState("page-numbers.skip", false);
  const [page, setPage] = useState(1);
  const run = useToolRun();

  const files = items.map((item) => item.file);
  const canRun = files.length > 0 && format.includes("{n}");

  function clearFiles() {
    run.reset();
    setItems([]);
    setPage(1);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  const options = { position, format, fontSize, color, startAt, skipFirstPage };
  const shown = useResultPreview({
    file: files[0] ?? null,
    page,
    optionsKey: JSON.stringify(options),
    // The sample is this page alone, so its number and the total are worked out here.
    make: async (sample, info) => {
      if (!canRun || (skipFirstPage && info.page === 1)) return null;
      return addPageNumbers(sample, {
        ...options,
        format: format.replace("{total}", String(info.pageCount)),
        startAt: startAt + info.page - (skipFirstPage ? 2 : 1),
        skipFirstPage: false,
      });
    },
  });

  async function handleRun() {
    await run.run((setProgress) => {
      return runBatch(files, (file) => addPageNumbers(file, options), setProgress);
    });
  }

  function handleReset() {
    clearFiles();
    run.reset();
  }

  const preview =
    files.length > 0 ? (
      <PreviewPane
        toolbar={<Pager page={page} pageCount={shown.pageCount ?? 0} onPage={setPage} />}
        note={files.length > 1 ? t("Showing {filesName}. All {filesCount} files get the same settings.", { filesName: files[0].name, filesCount: files.length }) : undefined}
      >
        <PageImage url={shown.url} alt={t("Page {page} with the current settings", { page })} loading={shown.loading} failed={shown.failed} />
      </PreviewPane>
    ) : undefined;

  if (run.status === "success") {
    return (
      <ToolShell tool={tool} preview={preview}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={files.reduce((sum, file) => sum + file.size, 0)}
            zipFilename="numbered.zip"
            onEdit={run.reset}
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} preview={preview} error={run.status === "error" ? run.error : null}>
      <ToolStep title={t("Files")}>
        <div className="flex flex-col gap-4">
          <FileDropzone
            accept={tool.accept}
            multiple={tool.multiple}
            maxFiles={tool.maxFiles}
            currentCount={items.length}
            onAccepted={(added) => {
              if (run.status === "error") run.reset();
              setItems((current) => [...current, ...added.map((file) => ({ id: crypto.randomUUID(), file }))]);
            }}
            disabled={run.status === "running"}
          />
          <FileList items={items} onRemove={handleRemove} onClearAll={clearFiles} disabled={run.status === "running"} />
        </div>
      </ToolStep>

      {files.length > 0 && (
        <ToolStep title={t("Numbering")}>
          <div className="flex flex-col gap-4">
            <Input
              label={t("Format")}
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              hint={t("Use {n} for the page number and {total} for the page count, e.g. \"Page {n} of {total}\".")}
              error={!format.includes("{n}") ? t("The format needs a {n} placeholder.") : undefined}
            />
            <Select
              label={t("Position")}
              options={POSITION_OPTIONS}
              value={position}
              onChange={(e) => setPosition(e.target.value as PageAnchorPosition)}
            />
            <Slider
              label={t("Font size")}
              min={6}
              max={36}
              step={1}
              value={fontSize}
              onChange={setFontSize}
              formatValue={(v) => `${v} pt`}
            />
            <label className="flex items-center gap-2 text-sm text-foreground">
              {t("Color")}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-16 cursor-pointer rounded-md border border-border-strong bg-surface focus-ring"
              />
            </label>
            <Input
              label={t("Start numbering at")}
              type="number"
              min={0}
              value={startAt}
              onChange={(e) => setStartAt(Math.max(0, Number(e.target.value) || 0))}
            />
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={skipFirstPage}
                onChange={(e) => setSkipFirstPage(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              {t("Skip the first page of each file (useful for a cover page)")}
            </label>
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Adding page numbers...")} detail={run.detail} onCancel={run.cancel} />
        ) : (
          files.length > 0 && (
            <Button type="button" disabled={!canRun} hint={t("The format needs {n} where the number goes.")} onClick={handleRun} className="self-start">
              {files.length > 1 ? t("Number {filesCount} files", { filesCount: files.length }) : t("Add page numbers")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
