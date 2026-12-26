"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { signPdf, type SignTarget } from "@/lib/pdf/sign";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { SignaturePad, type SignatureDrawing } from "@/components/SignaturePad";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useUnsavedWork } from "@/hooks/useUnsavedWork";
import { usePdfPagePreview } from "@/hooks/usePdfPagePreview";
import { PageImage, Pager, PreviewPane } from "@/components/PagePreview";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("sign-pdf")!;

type SignatureSource = "draw" | "upload";
type PageChoice = "last" | "first" | "page" | "all";

const SIGNATURE_IMAGE_ACCEPT = { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"] };

const PAGE_CHOICE_OPTIONS: { value: PageChoice; label: Msg }[] = [
  { value: "last", label: msg("Last page") },
  { value: "first", label: msg("First page") },
  { value: "page", label: msg("A specific page") },
  { value: "all", label: msg("Every page") },
];

interface Signature {
  blob: Blob;
  url: string;
  /** Height divided by width. */
  aspect: number;
  mimeType: "image/png" | "image/jpeg";
}

async function readImageAspect(blob: Blob): Promise<number> {
  const bitmap = await createImageBitmap(blob);
  const aspect = bitmap.height / bitmap.width;
  bitmap.close();
  return aspect;
}

export default function SignPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [source, setSource] = useState<SignatureSource>("draw");
  const [signature, setSignature] = useState<Signature | null>(null);
  const [drawing, setDrawing] = useState<SignatureDrawing | null>(null);
  const [pageChoice, setPageChoice] = useState<PageChoice>("last");
  const [specificPage, setSpecificPage] = useState(1);
  const [centerX, setCenterX] = useState(0.75);
  const [centerY, setCenterY] = useState(0.85);
  const [widthPercent, setWidthPercent] = useState(25);
  const run = useToolRun();
  const dragging = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const file = items[0]?.file ?? null;
  const previewPage = pageChoice === "last" ? 0 : pageChoice === "first" ? 1 : specificPage;
  const shown = usePdfPagePreview(file, previewPage);
  const pageCount = shown.pageCount;
  useUnsavedWork(file ? signature : null, run.status === "success");

  // Free the signature's object URL when it is replaced or the page closes.
  useEffect(() => {
    return () => {
      if (signature) URL.revokeObjectURL(signature.url);
    };
  }, [signature]);

  async function adoptSignature(blob: Blob | null, mimeType: Signature["mimeType"] = "image/png") {
    if (!blob) {
      setSignature(null);
      return;
    }
    try {
      const aspect = await readImageAspect(blob);
      setSignature({ blob, url: URL.createObjectURL(blob), aspect, mimeType });
    } catch {
      setSignature(null);
    }
  }

  function clearFile() {
    run.reset();
    setItems([]);
  }

  /** Turning the page also says which page to sign, unless every page is signed. */
  function showPage(page: number) {
    setSpecificPage(page);
    if (pageChoice === "all") return;
    setPageChoice(page === pageCount ? "last" : page === 1 ? "first" : "page");
  }

  // The signature is kept whole inside the page, the same way signPdf clamps it.
  const widthFraction = widthPercent / 100;
  const halfWidth = widthFraction / 2;

  function moveTo(clientX: number, clientY: number) {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const fractionX = (clientX - rect.left) / rect.width;
    const fractionY = (clientY - rect.top) / rect.height;
    // Height as a fraction of the page height depends on the preview's own ratio.
    const heightFraction = signature ? (widthFraction * signature.aspect * rect.width) / rect.height : 0;
    setCenterX(Math.min(Math.max(fractionX, halfWidth), 1 - halfWidth));
    setCenterY(Math.min(Math.max(fractionY, heightFraction / 2), 1 - heightFraction / 2));
  }

  const target: SignTarget =
    pageChoice === "all"
      ? { kind: "all" }
      : pageChoice === "first"
        ? { kind: "first" }
        : pageChoice === "last"
          ? { kind: "last" }
          : { kind: "page", pageNumber: specificPage };

  const canRun = !!file && !!signature;

  async function handleRun() {
    if (!file || !signature) return;
    await run.run(async () => {
      const result = await signPdf(file, {
        imageBytes: await signature.blob.arrayBuffer(),
        imageMimeType: signature.mimeType,
        target,
        centerX,
        centerY,
        widthFraction,
      });
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  function handleReset() {
    clearFile();
    setSignature(null);
    setDrawing(null);
    run.reset();
  }

  const running = run.status === "running";
  const pageInvalid = pageChoice === "page" && pageCount !== undefined && specificPage > pageCount;
  const preview = file ? (
    <PreviewPane
      note={
        !signature
          ? t("Go to the page to sign, then draw or upload your signature.")
          : t("Drag the signature, or click where it should go.") + (pageChoice === "all" ? " " + t("The same spot is used on every page.") : "")
      }
      toolbar={
        <Pager
          page={pageChoice === "last" ? (pageCount ?? 1) : previewPage}
          pageCount={pageCount ?? 0}
          onPage={showPage}
          disabled={running}
        />
      }
    >
      <PageImage
        url={shown.url}
        alt={t("Page {number} of the PDF", { number: shown.pageNumber ?? "" })}
        loading={shown.loading}
        failed={shown.failed}
        stageProps={{
          ref: stageRef,
          className: signature ? "touch-none select-none" : "",
          onPointerDown: (event) => {
            if (running || !signature) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragging.current = true;
            moveTo(event.clientX, event.clientY);
          },
          onPointerMove: (event) => {
            if (dragging.current) moveTo(event.clientX, event.clientY);
          },
          onPointerUp: () => {
            dragging.current = false;
          },
          onPointerCancel: () => {
            dragging.current = false;
          },
        }}
      >
        {signature && (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL
          <img
            src={signature.url}
            alt={t("Your signature, shown where it will be placed")}
            draggable={false}
            style={{ left: `${centerX * 100}%`, top: `${centerY * 100}%`, width: `${widthPercent}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 outline outline-1 outline-dashed outline-accent"
          />
        )}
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
            onReset={handleReset}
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
              if (run.status === "error") run.reset();
              setItems(files.slice(0, 1).map((f) => ({ id: crypto.randomUUID(), file: f })));
            }}
            disabled={running}
          />
          <FileList items={items} onRemove={clearFile} onClearAll={clearFile} disabled={running} />
        </div>
      </ToolStep>

      {file && (
        <ToolStep title={t("Signature")}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                {t("This places a picture of your signature on the page. It is not a certified digital signature, and the file is not locked afterward.")}
              </p>
            </div>
            <fieldset className="flex flex-wrap gap-x-6 gap-y-2" disabled={running}>
              <legend className="mb-1 text-sm font-medium text-foreground">{t("Signature")}</legend>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="signature-source"
                  checked={source === "draw"}
                  onChange={() => {
                    setSource("draw");
                    setSignature(null);
                    setDrawing(null);
                  }}
                  className="h-4 w-4 accent-accent"
                />
                {t("Draw it")}
              </label>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="signature-source"
                  checked={source === "upload"}
                  onChange={() => {
                    setSource("upload");
                    setSignature(null);
                  }}
                  className="h-4 w-4 accent-accent"
                />
                {t("Upload an image")}
              </label>
            </fieldset>

            {source === "draw" ? (
              <SignaturePad
                initial={drawing}
                onChange={(blob, next) => {
                  setDrawing(next);
                  void adoptSignature(blob);
                }}
                disabled={running}
              />
            ) : (
              <div className="flex flex-col gap-2">
                <FileDropzone
                  accept={SIGNATURE_IMAGE_ACCEPT}
                  multiple={false}
                  maxFiles={1}
                  currentCount={signature ? 1 : 0}
                  onAccepted={(files) => {
                    const image = files[0];
                    if (image) {
                      void adoptSignature(
                        image,
                        image.type === "image/jpeg" ? "image/jpeg" : "image/png",
                      );
                    }
                  }}
                  disabled={running}
                />
                <p className="text-sm text-muted-foreground">
                  {t("A PNG with a transparent background looks best. A JPEG keeps its white box.")}
                </p>
              </div>
            )}
          </div>
        </ToolStep>
      )}

      {file && signature && (
        <ToolStep title={t("Place it")}>
          <div className="flex flex-col gap-4">
            <Select
              label={t("Pages to sign")}
              options={PAGE_CHOICE_OPTIONS}
              value={pageChoice}
              onChange={(event) => {
                const choice = event.target.value as PageChoice;
                if (choice === "all") setSpecificPage(1);
                setPageChoice(choice);
              }}
              disabled={running}
            />
            {pageChoice === "page" && (
              <Input
                label={t("Page number")}
                type="number"
                min={1}
                max={pageCount}
                value={specificPage}
                onChange={(event) => setSpecificPage(Math.max(1, Number(event.target.value) || 1))}
                error={pageInvalid ? t("This document has {pageCount} pages.", { pageCount }) : undefined}
                disabled={running}
              />
            )}

            <Slider
              label={t("Horizontal position")}
              min={0}
              max={100}
              step={1}
              value={Math.round(centerX * 100)}
              onChange={(value) => setCenterX(Math.min(Math.max(value / 100, halfWidth), 1 - halfWidth))}
              formatValue={(value) => `${value}%`}
              disabled={running}
            />
            <Slider
              label={t("Vertical position")}
              min={0}
              max={100}
              step={1}
              value={Math.round(centerY * 100)}
              onChange={(value) => {
                const stage = stageRef.current;
                const heightFraction =
                  signature && stage
                    ? (widthFraction * signature.aspect * stage.clientWidth) / stage.clientHeight
                    : 0;
                setCenterY(Math.min(Math.max(value / 100, heightFraction / 2), 1 - heightFraction / 2));
              }}
              formatValue={(value) => `${value}%`}
              disabled={running}
            />
            <Slider
              label={t("Size")}
              min={8}
              max={60}
              step={1}
              value={widthPercent}
              onChange={setWidthPercent}
              formatValue={(value) => t("{value}% of page width", { value })}
              disabled={running}
            />
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {running ? (
          <ProgressBar progress={null} label={t("Placing the signature...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button
              type="button"
              disabled={!canRun || pageInvalid}
              hint={pageInvalid ? t("That page number is past the end of the PDF.") : t("Draw or upload a signature first.")}
              onClick={handleRun}
              className="self-start"
            >
              {t("Sign PDF")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
