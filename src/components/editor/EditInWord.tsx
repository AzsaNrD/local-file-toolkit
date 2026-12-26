"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileDown, FileUp } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ProgressBar } from "@/components/ProgressBar";
import { Button } from "@/components/ui/Button";
import { useCapabilities } from "@/hooks/useCapabilities";
import { convertOnServer } from "@/lib/convert-client";
import { triggerDownload } from "@/lib/download";
import type { AppError } from "@/lib/errors";
import { useT } from "@/hooks/useT";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** For changes that need real paragraphs and pages: out to Word, and back to PDF afterwards. */
export function EditInWord({ file, hasEdits, disabled }: { file: File; hasEdits: boolean; disabled: boolean }) {
  const t = useT();
  const { capabilities } = useCapabilities();
  const [busy, setBusy] = useState<"out" | "back" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const active = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => active.current?.abort(), []);

  if (!capabilities.word.available) return null;

  async function convert(direction: "out" | "back", input: File) {
    const controller = new AbortController();
    active.current = controller;
    setBusy(direction);
    setError(null);
    setMessage(null);
    const result = await convertOnServer({
      url: direction === "out" ? "/api/convert/pdf-to-word" : "/api/convert/office-to-pdf",
      file: input,
      mimeType: direction === "out" ? DOCX_MIME : "application/pdf",
      fallbackName: input.name.replace(/\.[^.]+$/, direction === "out" ? ".docx" : ".pdf"),
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    triggerDownload(result.output.blob, result.output.name);
    setMessage(
      direction === "out"
        ? t("Downloaded {name}. Edit it in Word, save it, close Word, then choose it below.", { name: result.output.name })
        : t("Downloaded {name}.", { name: result.output.name }),
    );
  }

  return (
    <Card>
      <details className="group">
        {/* Closed at first: most edits happen on the page, and the panel then fits without scrolling. */}
        <summary className="-m-2 flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md p-2 font-mono text-sm font-semibold text-muted-foreground hover:text-accent focus-ring">
          {t("Bigger changes: edit in Word")}
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-foreground">
            {t("To rewrite whole pages, turn the PDF into a Word file, edit it there, and turn it back. The layout can shift a little on the way.")}
            {hasEdits && " " + t("The Word file starts from the original PDF, without the changes you made here.")}
          </p>
          {busy ? (
            <ProgressBar
              progress={null}
              label={busy === "out" ? t("Word is reading the PDF...") : t("Making the PDF...")}
              onCancel={() => {
                active.current?.abort();
                setBusy(null);
              }}
            />
          ) : (
            <div className="flex flex-col items-start gap-2">
              <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => void convert("out", file)}>
                <FileDown aria-hidden="true" className="h-4 w-4" />
                {t("Download as Word file")}
              </Button>
              <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => picker.current?.click()}>
                <FileUp aria-hidden="true" className="h-4 w-4" />
                {t("Turn Word file into PDF")}
              </Button>
              <input
                ref={picker}
                type="file"
                accept=".docx,.doc"
                className="hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const edited = event.target.files?.[0];
                  event.target.value = "";
                  if (edited) void convert("back", edited);
                }}
              />
            </div>
          )}
          {message && (
            <p role="status" className="text-sm text-foreground">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error.message}
            </p>
          )}
        </div>
      </details>
    </Card>
  );
}
