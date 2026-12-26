"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ProgressBar } from "@/components/ProgressBar";
import { useT } from "@/hooks/useT";
import { msg } from "@/lib/i18n";

/** The desk the preview lies on: an optional row of controls, then the content, then a note. */
export function PreviewPane({
  toolbar,
  note,
  children,
}: {
  toolbar?: React.ReactNode;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section aria-label={t("Preview")} className="flex flex-col gap-3">
      {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
      <div className="rounded-lg border border-border bg-muted p-2 sm:p-4">{children}</div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </section>
  );
}

export interface PagerProps {
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  disabled?: boolean;
  /** What is being counted: "page" unless the preview shows printed sheets. */
  unit?: keyof typeof UNITS;
}

const UNITS = {
  page: { name: msg("Page"), previous: msg("Previous page"), next: msg("Next page") },
  sheet: { name: msg("Sheet"), previous: msg("Previous sheet"), next: msg("Next sheet") },
  side: { name: msg("Side"), previous: msg("Previous side"), next: msg("Next side") },
};

export function Pager({ page, pageCount, onPage, disabled, unit = "page" }: PagerProps) {
  const t = useT();
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled || page <= 1}
        aria-label={t(UNITS[unit].previous)}
        onClick={() => onPage(page - 1)}
        className="w-11 px-0"
      >
        <ChevronLeft aria-hidden="true" className="h-4 w-4" />
      </Button>
      <p role="status" className="min-w-24 text-center font-mono text-sm tabular-nums text-foreground">
        {t(UNITS[unit].name)} {page}
        {pageCount ? " " + t("of {pageCount}", { pageCount }) : ""}
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled || page >= pageCount}
        aria-label={t(UNITS[unit].next)}
        onClick={() => onPage(page + 1)}
        className="w-11 px-0"
      >
        <ChevronRight aria-hidden="true" className="h-4 w-4" />
      </Button>
    </div>
  );
}

export interface PageImageProps {
  url?: string;
  alt: string;
  loading?: boolean;
  failed?: boolean;
  /** Drawn over the page and exactly its size: boxes to cover, a signature, crop margins. */
  children?: React.ReactNode;
  /** Extra props for the element that wraps the page, for tools that drag on it. */
  stageProps?: React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> };
}

/** One whole page, as large as fits the window, with room for an overlay on top. */
export function PageImage({ url, alt, loading, failed, children, stageProps }: PageImageProps) {
  const t = useT();
  if (!url) {
    return (
      <div className="mx-auto flex aspect-[3/4] w-full max-w-xl items-center justify-center bg-paper px-6">
        {failed ? (
          <p className="text-center text-sm text-paper-foreground">{t("This page could not be shown.")}</p>
        ) : (
          <p role="status" className="font-mono text-sm text-paper-foreground">{t("Loading the page...")}</p>
        )}
      </div>
    );
  }
  const { className = "", ...rest } = stageProps ?? {};
  return (
    <div {...rest} className={`relative mx-auto w-full overflow-hidden bg-paper lg:w-fit ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local data URL from a canvas */}
      <img
        src={url}
        alt={alt}
        draggable={false}
        className="block h-auto w-full lg:max-h-[calc(100dvh-13.5rem)] lg:w-auto lg:max-w-full"
      />
      {children}
      {loading && (
        <div className="absolute inset-x-0 top-0 bg-background/85 p-3">
          <ProgressBar progress={null} label={t("Updating the preview...")} />
        </div>
      )}
    </div>
  );
}
