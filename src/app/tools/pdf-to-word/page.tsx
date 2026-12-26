"use client";

import { useState } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { convertOnServer } from "@/lib/convert-client";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { CapabilityGate } from "@/components/CapabilityGate";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("pdf-to-word")!;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export default function PdfToWordPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const run = useToolRun();

  function handleAccepted(files: File[]) {
    if (run.status === "error") run.reset();
    setItems((current) => [...current, ...files.map((file) => ({ id: crypto.randomUUID(), file }))]);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  const inputSizeBytes = items.reduce((sum, item) => sum + item.file.size, 0);

  async function handleRun() {
    await run.run((setProgress, signal) => {
      return runBatch(
        items.map((item) => item.file),
        (file) =>
          convertOnServer({
            url: "/api/convert/pdf-to-word",
            file,
            mimeType: DOCX_MIME,
            fallbackName: `${file.name}.docx`,
            signal,
          }),
        setProgress,
      );
    });
  }

  function handleReset() {
    setItems([]);
    run.reset();
  }

  if (run.status === "success") {
    return (
      <ToolShell tool={tool}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={inputSizeBytes}
            zipFilename="converted.zip"
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} error={run.status === "error" ? run.error : null}>
      <CapabilityGate capability="word">
        <ToolStep title={t("Files")}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                {t("This tool opens each PDF in Microsoft Word on this computer, hidden, and saves it as a Word file. Nothing leaves your machine. Close Word first: it cannot convert while Word is open.")}
              </p>
            </div>
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                {t("Word rebuilds paragraphs and tables from the page, but a PDF with many graphics or columns can still need fixing. Scanned PDFs have no text to convert: run OCR PDF on them first. Password-protected PDFs need their password removed first.")}
              </p>
            </div>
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
              disabled={run.status === "running"}
            />
          </div>
        </ToolStep>

        <ToolAction>
          {run.status === "running" ? (
            <ProgressBar progress={run.progress} label={t("Converting files, one at a time...")} detail={run.detail} onCancel={run.cancel} />
          ) : (
            items.length > 0 && (
              <Button type="button" onClick={handleRun} className="self-start">
                {t("Convert {itemsCount} file{s}", { itemsCount: items.length, s: items.length === 1 ? "" : "s" })}
              </Button>
            )
          )}
        </ToolAction>
      </CapabilityGate>
    </ToolShell>
  );
}
