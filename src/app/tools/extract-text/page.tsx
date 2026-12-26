"use client";

import { useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { extractTextFromPdf } from "@/lib/pdf/extract-text";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ResultPanel } from "@/components/ResultPanel";
import { ProgressBar } from "@/components/ProgressBar";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("extract-text")!;

export default function ExtractTextPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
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
    await run.run((setProgress) => {
      return runBatch(files, extractTextFromPdf, setProgress);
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
            zipFilename="text.zip"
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
          <p className="text-xs text-muted-foreground">
            {t("Text is read line by line from each page's layout, so complex columns or tables may not come out in the original order.")}
          </p>
        </div>
      </ToolStep>

      <ToolAction>
        {run.status === "running" ? (
          <ProgressBar progress={run.progress} label={t("Extracting text...")} detail={run.detail} onCancel={run.cancel} />
        ) : (
          files.length > 0 && (
            <Button type="button" onClick={handleRun} className="self-start">
              {files.length > 1 ? t("Extract text from {filesCount} files", { filesCount: files.length }) : t("Extract text")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
