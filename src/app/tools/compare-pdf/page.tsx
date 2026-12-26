"use client";

import { useEffect, useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import type { PageComparison, PageVerdict } from "@/lib/pdf/compare";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Lightbox } from "@/components/Lightbox";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { PageImage, Pager, PreviewPane } from "@/components/PagePreview";
import { usePdfPagePreview } from "@/hooks/usePdfPagePreview";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const tool = getToolBySlug("compare-pdf")!;

const VERDICT_TEXT: Record<PageVerdict, Msg> = {
  same: msg("No visible change"),
  changed: msg("Changed"),
  "size-differs": msg("Page size is different"),
  "only-original": msg("Only in the original"),
  "only-revised": msg("Only in the revised file"),
};

export default function ComparePdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [pages, setPages] = useState<PageComparison[]>([]);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [zoomed, setZoomed] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const run = useToolRun();

  const original = usePdfPagePreview(items[0]?.file ?? null, page);
  const revised = usePdfPagePreview(items[1]?.file ?? null, page);
  const preview =
    items.length === 2 ? (
      <PreviewPane
        toolbar={
          <Pager page={page} pageCount={Math.max(original.pageCount ?? 0, revised.pageCount ?? 0)} onPage={setPage} />
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            { label: t("Original"), shown: original },
            { label: t("Revised"), shown: revised },
          ].map(({ label, shown }) => (
            <figure key={label} className="flex min-w-0 flex-col gap-2">
              <figcaption className="font-mono text-sm text-foreground">{label}</figcaption>
              {shown.pageCount !== undefined && page > shown.pageCount ? (
                <p className="text-sm text-muted-foreground">{t("This file ends at page {pageCount}.", { pageCount: shown.pageCount })}</p>
              ) : (
                <PageImage url={shown.url} alt={t("{label}, page {page}", { label, page })} loading={shown.loading} failed={shown.failed} />
              )}
            </figure>
          ))}
        </div>
      </PreviewPane>
    ) : undefined;

  const labelled = items.map((item, index) => ({
    ...item,
    meta: index === 0 ? t("Original") : t("Revised"),
  }));

  useEffect(() => {
    const created: Record<number, string> = {};
    for (const entry of pages) {
      if (entry.highlight) created[entry.page] = URL.createObjectURL(entry.highlight);
    }
    // Object URLs are browser resources created from the comparison result.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrls(created);
    return () => {
      for (const url of Object.values(created)) URL.revokeObjectURL(url);
    };
  }, [pages]);

  function handleReset() {
    run.reset();
    setItems([]);
    setPages([]);
    setZoomed(null);
    setPage(1);
  }

  async function handleRun() {
    if (items.length !== 2) return;
    await run.run(async (setProgress) => {
      const { comparePdfs } = await import("@/lib/pdf/compare");
      const result = await comparePdfs(items[0].file, items[1].file, (done, total) =>
        setProgress((done / total) * 100),
      );
      if (!result.ok) throw result.error;
      setPages(result.pages);
      return result.report ? [result.report] : [];
    });
  }

  if (run.status === "success") {
    const differing = pages.filter((entry) => entry.verdict !== "same");
    return (
      <ToolShell tool={tool}>
        <ToolStep title={t("What changed")}>
          {differing.length === 0 ? (
            <p className="text-sm text-foreground">
              {t("No visible differences. All {pagesCount} page{s} look the same.", { pagesCount: pages.length, s: pages.length === 1 ? "" : "s" })}
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              <p className="font-mono text-sm tabular-nums text-muted-foreground">
                {t("{differingCount} of {pagesCount} page{s} differ. The changed areas are marked in red on the revised page.", { differingCount: differing.length, pagesCount: pages.length, s: pages.length === 1 ? "" : "s" })}
              </p>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {differing.map((entry) => (
                  <li key={entry.page} className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3">
                    <p className="font-mono text-sm text-foreground">
                      {t("Page {page}", { page: entry.page })}: {t(VERDICT_TEXT[entry.verdict])}
                      {entry.verdict === "changed" && " " + t("({percent}% of the page)", { percent: Math.max(1, Math.round(entry.changedShare * 100)) })}
                    </p>
                    {urls[entry.page] && (
                      <button
                        type="button"
                        onClick={() => setZoomed(entry.page)}
                        aria-label={t("Enlarge the marked page {page}", { page: entry.page })}
                        className="overflow-hidden rounded border border-border focus-ring"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                        <img src={urls[entry.page]} alt="" className="block h-auto w-full" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {zoomed !== null && urls[zoomed] && (
            <Lightbox src={urls[zoomed]} alt={t("Page {page} with changes marked", { page: zoomed })} onClose={() => setZoomed(null)} />
          )}
        </ToolStep>
        <ToolStep title={t("Result")}>
          {run.outputs.length > 0 ? (
            <ResultPanel outputs={run.outputs} elapsedMs={run.elapsedMs} onReset={handleReset} />
          ) : (
            <Button type="button" variant="secondary" onClick={handleReset} className="self-start">
              {t("Compare other files")}
            </Button>
          )}
        </ToolStep>
      </ToolShell>
    );
  }

  const busy = run.status === "running";

  return (
    <ToolShell tool={tool} preview={preview} error={run.status === "error" ? run.error : null}>
      <ToolStep title={t("Two files")}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {t("Add the original first and the revised version second. The order can be changed in the list.")}
          </p>
          <FileDropzone
            accept={tool.accept}
            multiple
            maxFiles={2}
            currentCount={items.length}
            onAccepted={(files) => {
              if (run.status === "error") run.reset();
              setItems((current) =>
                [...current, ...files.map((f) => ({ id: crypto.randomUUID(), file: f }))].slice(0, 2),
              );
            }}
            disabled={busy}
          />
          <FileList
            items={labelled}
            reorderable
            onReorder={(next) => setItems(next.map(({ id, file }) => ({ id, file })))}
            onRemove={(id) => setItems((current) => current.filter((item) => item.id !== id))}
            onClearAll={() => {
              run.reset();
              setItems([]);
            }}
            disabled={busy}
          />
        </div>
      </ToolStep>

      <ToolAction>
        {busy ? (
          <ProgressBar progress={run.progress} label={t("Comparing page by page...")} onCancel={run.cancel} />
        ) : (
          items.length > 0 && (
            <Button type="button" disabled={items.length !== 2} hint={t("Add exactly 2 PDFs to compare.")} onClick={handleRun} className="self-start">
              {items.length === 2 ? t("Compare") : t("Add one more PDF to compare")}
            </Button>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
