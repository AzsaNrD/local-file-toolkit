"use client";

import { useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { ocrPdf, type OcrLanguage } from "@/lib/pdf/ocr";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ResultPanel } from "@/components/ResultPanel";
import { ProgressBar } from "@/components/ProgressBar";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useStoredState, oneOf } from "@/hooks/useStoredState";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("ocr-pdf")!;

const LANGUAGE_OPTIONS: { value: OcrLanguage; label: Msg | string }[] = [
  { value: "eng", label: msg("English") },
  { value: "ind", label: msg("Indonesian") },
  { value: "eng+ind", label: "English + Indonesian" },
];

export default function OcrPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [language, setLanguage] = useStoredState<OcrLanguage>("ocr-pdf.language", "eng", oneOf(LANGUAGE_OPTIONS.map((option) => option.value)));
  const run = useToolRun();

  const files = items.map((item) => item.file);

  function clearFiles() {
    run.reset();
    setItems([]);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  async function handleRun() {
    await run.run((setProgress, signal) => {
      return runBatch(files, (file, onProgress) => ocrPdf(file, { language }, onProgress, signal), setProgress);
    });
  }

  function handleReset() {
    clearFiles();
    run.reset();
  }

  if (run.status === "success") {
    return (
      <ToolShell tool={tool}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={files.reduce((sum, file) => sum + file.size, 0)}
            zipFilename="searchable.zip"
            onEdit={run.reset}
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
        <ToolStep title={t("Language")}>
          <div className="flex flex-col gap-4">
            <Select
              label={t("Text language in the document")}
              options={LANGUAGE_OPTIONS}
              value={language}
              onChange={(e) => setLanguage(e.target.value as OcrLanguage)}
            />
            <p className="text-xs text-muted-foreground">
              {t("Matching the actual language improves recognition accuracy.")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("The first run downloads a one-time language file (a few MB) from this app's own server, not a third party, and caches it in your browser. The page stays exactly as it looks now; only a hidden, searchable text layer is added underneath.")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("A page that already has real, selectable text is left as-is: only pages that are just an image (a scan or a photo) get a text layer added.")}
            </p>
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Recognizing text... this can take a while for long documents.")} detail={run.detail} onCancel={run.cancel} />
        ) : (
          files.length > 0 && (
            <Button type="button" onClick={handleRun} className="self-start">
              {files.length > 1 ? t("Make {filesCount} files searchable", { filesCount: files.length }) : t("Make searchable")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
