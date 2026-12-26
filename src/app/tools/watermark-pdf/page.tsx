"use client";

import { useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { addWatermark, type WatermarkOptions, type WatermarkPosition } from "@/lib/pdf/watermark";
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

const tool = getToolBySlug("watermark-pdf")!;

type Mode = "text" | "image";

const IMAGE_ACCEPT = { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"] };

const POSITION_OPTIONS: { value: WatermarkPosition; label: Msg }[] = [
  { value: "top-left", label: msg("Top left") },
  { value: "top-center", label: msg("Top center") },
  { value: "top-right", label: msg("Top right") },
  { value: "center-left", label: msg("Center left") },
  { value: "center", label: msg("Center") },
  { value: "center-right", label: msg("Center right") },
  { value: "bottom-left", label: msg("Bottom left") },
  { value: "bottom-center", label: msg("Bottom center") },
  { value: "bottom-right", label: msg("Bottom right") },
];

export default function WatermarkPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [mode, setMode] = useStoredState<Mode>("watermark-pdf.mode", "text", oneOf(["text", "image"]));
  const [text, setText] = useStoredState("watermark-pdf.text", "CONFIDENTIAL");
  const [fontSize, setFontSize] = useStoredState("watermark-pdf.size", 48);
  const [color, setColor] = useStoredState("watermark-pdf.color", "#ff0000", isHexColor);
  const [imageItem, setImageItem] = useState<FileListItem | null>(null);
  const [widthPercent, setWidthPercent] = useStoredState("watermark-pdf.width", 25);
  const [opacity, setOpacity] = useStoredState("watermark-pdf.opacity", 0.3);
  const [rotation, setRotation] = useStoredState("watermark-pdf.rotation", 45);
  const [position, setPosition] = useStoredState<WatermarkPosition>("watermark-pdf.position", "center", oneOf(POSITION_OPTIONS.map((option) => option.value)));
  const [page, setPage] = useState(1);
  const run = useToolRun();

  const files = items.map((item) => item.file);
  const canRun = files.length > 0 && (mode === "text" ? text.trim().length > 0 : !!imageItem);

  function clearFiles() {
    run.reset();
    setItems([]);
    setPage(1);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  async function readOptions(): Promise<WatermarkOptions> {
    const shared = { opacity, rotationDegrees: rotation, position };
    if (mode === "text") return { mode, text, fontSize, color, ...shared };
    const image = imageItem!.file;
    return { mode, imageBytes: await image.arrayBuffer(), imageMimeType: image.type, widthPercent, ...shared };
  }

  const shown = useResultPreview({
    file: files[0] ?? null,
    page,
    optionsKey: JSON.stringify([mode, text, fontSize, color, imageItem?.id, widthPercent, opacity, rotation, position]),
    make: async (sample) => (canRun ? addWatermark(sample, await readOptions()) : null),
  });

  async function handleRun() {
    await run.run(async (setProgress) => {
      const options = await readOptions();
      return runBatch(files, (file) => addWatermark(file, options), setProgress);
    });
  }

  function handleReset() {
    clearFiles();
    setImageItem(null);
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
            zipFilename="watermarked.zip"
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
        <ToolStep title={t("Watermark")}>
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-foreground">{t("Watermark type")}</legend>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="watermark-mode"
                  checked={mode === "text"}
                  onChange={() => setMode("text")}
                  className="h-4 w-4 accent-accent"
                />
                {t("Text")}
              </label>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="watermark-mode"
                  checked={mode === "image"}
                  onChange={() => setMode("image")}
                  className="h-4 w-4 accent-accent"
                />
                {t("Image")}
              </label>
            </fieldset>

            {mode === "text" ? (
              <>
                <Input label={t("Text")} value={text} onChange={(e) => setText(e.target.value)} />
                <Slider
                  label={t("Font size")}
                  min={8}
                  max={150}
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
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <FileDropzone
                  accept={IMAGE_ACCEPT}
                  multiple={false}
                  maxFiles={1}
                  currentCount={imageItem ? 1 : 0}
                  onAccepted={(files) =>
                    setImageItem(files[0] ? { id: crypto.randomUUID(), file: files[0] } : null)
                  }
                />
                {imageItem && (
                  <FileList
                    items={[imageItem]}
                    onRemove={() => setImageItem(null)}
                    onClearAll={() => setImageItem(null)}
                  />
                )}
                <Slider
                  label={t("Size")}
                  min={5}
                  max={80}
                  step={1}
                  value={widthPercent}
                  onChange={setWidthPercent}
                  formatValue={(v) => t("{value}% of page width", { value: v })}
                />
              </div>
            )}

            <Select
              label={t("Position")}
              options={POSITION_OPTIONS}
              value={position}
              onChange={(e) => setPosition(e.target.value as WatermarkPosition)}
            />
            <Slider
              label={t("Opacity")}
              min={0.05}
              max={1}
              step={0.05}
              value={opacity}
              onChange={setOpacity}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
            <Slider
              label={t("Rotation")}
              min={-180}
              max={180}
              step={5}
              value={rotation}
              onChange={setRotation}
              formatValue={(v) => `${v}°`}
            />
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Adding watermark...")} detail={run.detail} onCancel={run.cancel} />
        ) : (
          files.length > 0 && (
            <Button type="button" disabled={!canRun} hint={mode === "text" ? t("Type the watermark text.") : t("Choose the logo image.")} onClick={handleRun} className="self-start">
              {files.length > 1 ? t("Watermark {filesCount} files", { filesCount: files.length }) : t("Add watermark")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
