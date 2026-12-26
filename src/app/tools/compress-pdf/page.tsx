"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { convertOnServer } from "@/lib/convert-client";
import { formatBytes, splitExtension } from "@/lib/format";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { CapabilityGate } from "@/components/CapabilityGate";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useStoredState, oneOf } from "@/hooks/useStoredState";
import { useT } from "@/hooks/useT";
import { msg, translate, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("compress-pdf")!;

type Goal = "screen" | "ebook" | "printer" | "target";

const GOAL_OPTIONS: { value: Goal; label: Msg }[] = [
  { value: "screen", label: msg("Smaller file (72 DPI images)") },
  { value: "ebook", label: msg("Balanced (150 DPI images)") },
  { value: "printer", label: msg("Better quality (300 DPI images)") },
  { value: "target", label: msg("Fit under a size I choose") },
];

/** What the person should know when a file did not come out the way they asked. */
function noteFor(file: File, sizeBytes: number, note: string | null, targetMB: number | null): string | null {
  if (note === "above-target") {
    return translate("{fileName}: {targetMB} MB was not possible. This is the smallest version, {sizeBytes}.", { fileName: file.name, targetMB, sizeBytes: formatBytes(sizeBytes) });
  }
  if (note !== "unchanged") return null;
  return targetMB !== null
    ? translate("{fileName} was already under {targetMB} MB, so it was not changed.", { fileName: file.name, targetMB })
    : translate("{fileName} did not get any smaller, so you get the original back.", { fileName: file.name });
}

export default function CompressPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [goal, setGoal] = useStoredState<Goal>("compress-pdf.goal", "ebook", oneOf(GOAL_OPTIONS.map((option) => option.value)));
  const [target, setTarget] = useStoredState("compress-pdf.target", "2");
  const [notes, setNotes] = useState<string[]>([]);
  const run = useToolRun();

  function handleAccepted(files: File[]) {
    if (run.status === "error") run.reset();
    setItems((current) => [...current, ...files.map((file) => ({ id: crypto.randomUUID(), file }))]);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  const byTarget = goal === "target";
  // A comma is the decimal mark in Indonesian and many other languages.
  const targetMB = Number(target.replace(",", "."));
  const targetValid = !byTarget || (Number.isFinite(targetMB) && targetMB > 0);

  const inputSizeBytes = items.reduce((sum, item) => sum + item.file.size, 0);

  async function handleRun() {
    await run.run(async (setProgress, signal) => {
      const resultNotes: string[] = [];
      const outputs = await runBatch(
        items.map((item) => item.file),
        async (file) => {
          const result = await convertOnServer({
            url: "/api/convert/compress-pdf",
            file,
            fields: byTarget ? { targetBytes: String(Math.round(targetMB * 1024 * 1024)) } : { level: goal },
            mimeType: "application/pdf",
            fallbackName: `${splitExtension(file.name).base}-compressed.pdf`,
            signal,
          });
          if (result.ok) {
            const note = noteFor(file, result.output.sizeBytes, result.headers.get("X-Compress-Note"), byTarget ? targetMB : null);
            if (note) resultNotes.push(note);
          }
          return result;
        },
        setProgress,
      );
      setNotes(resultNotes);
      return outputs;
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
            zipFilename="compressed.zip"
            notes={notes}
            onEdit={run.reset}
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} error={run.status === "error" ? run.error : null}>
      <CapabilityGate capability="ghostscript">
        <ToolStep title={t("Files")}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                {t("This tool sends the file to the local converter running on this computer. It does not leave your machine.")}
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

        {items.length > 0 && (
          <ToolStep title={t("Options")}>
            <div className="flex flex-col gap-4">
              <Select
                label={t("Goal")}
                options={GOAL_OPTIONS}
                value={goal}
                onChange={(e) => setGoal(e.target.value as Goal)}
              />
              {byTarget && (
                <Input
                  label={t("Largest size per file, in MB")}
                  inputMode="decimal"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  hint={t("Tries several picture qualities and keeps the best one that fits, so it takes longer. Text stays sharp.")}
                  error={targetValid ? undefined : t("Type a number above 0, such as 2 or 0.5.")}
                />
              )}
            </div>
          </ToolStep>
        )}

        <ToolAction>
          {run.status === "running" ? (
            <ProgressBar progress={run.progress} label={t("Compressing PDFs, one at a time...")} detail={run.detail} onCancel={run.cancel} />
          ) : (
            items.length > 0 && (
              <Button type="button" disabled={!targetValid} onClick={handleRun} className="self-start">
                {t("Compress {itemsCount} file{s}", { itemsCount: items.length, s: items.length === 1 ? "" : "s" })}
              </Button>
            )
          )}
        </ToolAction>
      </CapabilityGate>
    </ToolShell>
  );
}
