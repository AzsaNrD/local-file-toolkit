"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import {
  countSides,
  layOutForPrint,
  type PagesPerSheet,
  type PaperSize,
  type PrintLayoutOptions,
} from "@/lib/pdf/print-layout";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useToolRun } from "@/hooks/useToolRun";
import { usePdfPagePreview } from "@/hooks/usePdfPagePreview";
import { useStoredState, oneOf } from "@/hooks/useStoredState";
import { PageImage, Pager, PreviewPane } from "@/components/PagePreview";
import { useResultPreview } from "@/hooks/useResultPreview";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("print-layout")!;

type Layout = "2" | "4" | "6" | "9" | "booklet";

const LAYOUT_OPTIONS: { value: Layout; label: Msg }[] = [
  { value: "2", label: msg("2 pages per sheet") },
  { value: "4", label: msg("4 pages per sheet") },
  { value: "6", label: msg("6 pages per sheet") },
  { value: "9", label: msg("9 pages per sheet") },
  { value: "booklet", label: msg("Booklet (print, stack and fold)") },
];

const PAPER_OPTIONS: { value: PaperSize; label: Msg | string }[] = [
  { value: "a4", label: "A4 (210 x 297 mm)" },
  { value: "f4", label: msg("F4 or Folio (215 x 330 mm)") },
  { value: "a3", label: "A3 (297 x 420 mm)" },
  { value: "letter", label: msg("Letter (8.5 x 11 in)") },
];

export default function PrintLayoutPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [layout, setLayout] = useStoredState<Layout>("print-layout.layout", "2", oneOf(LAYOUT_OPTIONS.map((option) => option.value)));
  const [paper, setPaper] = useStoredState<PaperSize>("print-layout.paper", "a4", oneOf(PAPER_OPTIONS.map((option) => option.value)));
  const [frame, setFrame] = useStoredState("print-layout.frame", false);
  const [sheet, setSheet] = useState(1);
  const run = useToolRun();

  const file = items[0]?.file ?? null;
  const booklet = layout === "booklet";
  const options: PrintLayoutOptions = booklet
    ? { mode: "booklet", paper, frame }
    : { mode: "grid", perSheet: Number(layout) as PagesPerSheet, paper, frame };
  const shown = useResultPreview({
    file,
    page: sheet,
    optionsKey: JSON.stringify(options),
    make: (source) => layOutForPrint(source, options, () => {}),
    wholeFile: true,
  });
  const { pageCount } = usePdfPagePreview(file, 1, 160);
  const sides = pageCount ? countSides(pageCount, options) : 0;
  const sheets = booklet ? sides / 2 : sides;

  function clearFile() {
    run.reset();
    setSheet(1);
    setItems([]);
  }

  async function handleRun() {
    if (!file) return;
    await run.run(async (setProgress) => {
      const result = await layOutForPrint(file, options, (done, total) => setProgress((done / total) * 100));
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  const preview = file ? (
    <PreviewPane
      toolbar={<Pager unit={booklet ? "side" : "sheet"} page={sheet} pageCount={sides} onPage={setSheet} />}
    >
      <PageImage url={shown.url} alt={booklet ? t("Side {number} as it will print", { number: sheet }) : t("Sheet {number} as it will print", { number: sheet })} loading={shown.loading} failed={shown.failed} />
    </PreviewPane>
  ) : undefined;

  if (run.status === "success") {
    return (
      <ToolShell tool={tool} preview={preview}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={file?.size}
            notes={booklet ? [t("Print on both sides, flipped on the short edge. Then stack the sheets and fold them in half.")] : []}
            onEdit={run.reset}
            onReset={clearFile}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  const busy = run.status === "running";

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
              setItems(files.slice(0, 1).map((f) => ({ id: crypto.randomUUID(), file: f })));
            }}
            disabled={busy}
          />
          <FileList items={items} onRemove={clearFile} onClearAll={clearFile} disabled={busy} />
        </div>
      </ToolStep>

      {file && (
        <ToolStep title={t("Layout")}>
          <div className="flex flex-col gap-4">
            <Select
              label={t("Layout")}
              options={LAYOUT_OPTIONS}
              value={layout}
              disabled={busy}
              onChange={(event) => {
                setSheet(1);
                setLayout(event.target.value as Layout);
              }}
            />
            <Select
              label={t("Paper")}
              options={PAPER_OPTIONS}
              value={paper}
              disabled={busy}
              onChange={(event) => setPaper(event.target.value as PaperSize)}
            />
            <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={frame}
                disabled={busy}
                onChange={(event) => setFrame(event.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              {t("Draw a thin line around each page")}
            </label>
            {pageCount ? (
              <p role="status" className="font-mono text-sm tabular-nums text-foreground">
                {t(
                  booklet
                    ? "{pages} page{s} on {sheets} sheet{s2}, printed on both sides"
                    : "{pages} page{s} on {sheets} sheet{s2}",
                  { pages: pageCount, s: pageCount === 1 ? "" : "s", sheets, s2: sheets === 1 ? "" : "s" },
                )}
              </p>
            ) : null}
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>{t("Filled form answers are printed. Links, comments and highlights are not carried over.")}</p>
            </div>
          </div>
        </ToolStep>
      )}

      <ToolAction>
        {busy ? (
          <ProgressBar progress={run.progress} label={t("Placing pages on sheets...")} onCancel={run.cancel} />
        ) : (
          file && (
            <Button type="button" onClick={handleRun} className="self-start">
              {booklet ? t("Make the booklet") : t("Arrange the pages")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
