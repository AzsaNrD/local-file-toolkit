"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocument } from "pdf-lib";
import type { FileResult } from "@/lib/batch";

export interface ResultPreviewOptions {
  file: File | null;
  /** Page of the result to show, from 1. */
  page: number;
  /** Changes whenever an option that affects the result changes. */
  optionsKey: string;
  /**
   * Makes the result to look at. It gets a one-page PDF holding only the shown page, which keeps a
   * long document quick, or the whole file with `wholeFile`.
   */
  make: (sample: File, info: { page: number; pageCount: number }) => Promise<FileResult | null>;
  wholeFile?: boolean;
}

interface PreviewState {
  key: string;
  url?: string;
  /** Pages in the file that was drawn: the source's own count, or the result's with `wholeFile`. */
  pageCount?: number;
  failed?: boolean;
}

const WAIT_MS = 250;
const PREVIEW_WIDTH = 1200;

/**
 * Shows the real output while options change, by running the tool itself on what is on screen. A
 * drawn imitation would drift from the file people download.
 */
export function useResultPreview({ file, page, optionsKey, make, wholeFile = false }: ResultPreviewOptions) {
  const [state, setState] = useState<PreviewState>({ key: "" });
  const source = useRef<{ file: File; doc: PDFDocument } | null>(null);
  const makeRef = useRef(make);
  useEffect(() => {
    makeRef.current = make;
  });

  const key = file ? `${file.name}:${file.size}:${file.lastModified}:${page}:${optionsKey}` : "";

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [{ loadPdf }, { loadPdfForThumbnails, renderThumbnail }] = await Promise.all([
          import("@/lib/pdf/load"),
          import("@/lib/pdf/thumbnails"),
        ]);
        if (source.current?.file !== file) {
          const loaded = await loadPdf(await file.arrayBuffer());
          if (!loaded.ok) throw loaded.error;
          source.current = { file, doc: loaded.doc };
        }
        const { doc } = source.current;
        const pageCount = doc.getPageCount();
        const shown = Math.min(Math.max(1, page), pageCount);

        let sample = file;
        if (!wholeFile) {
          const [{ PDFDocument }, { copyPagesLinked }] = await Promise.all([
            import("pdf-lib"),
            import("@/lib/pdf/copy-pages"),
          ]);
          const single = await PDFDocument.create();
          for (const copied of await copyPagesLinked(single, doc, [shown - 1])) single.addPage(copied);
          sample = new File([new Uint8Array(await single.save())], file.name, { type: "application/pdf" });
        }
        const result = await makeRef.current(sample, { page: shown, pageCount });
        if (result && !result.ok) throw result.error;

        const pdf = await loadPdfForThumbnails(await (result ? result.output.blob : sample).arrayBuffer());
        const target = wholeFile ? Math.min(Math.max(1, page), pdf.numPages) : 1;
        const url = await renderThumbnail(pdf, target, PREVIEW_WIDTH);
        const count = wholeFile ? pdf.numPages : pageCount;
        await pdf.loadingTask.destroy();
        if (!cancelled) setState({ key, url, pageCount: count });
      } catch {
        // The last good preview stays up; running the tool reports the actual problem.
        if (!cancelled) setState((current) => ({ ...current, key, failed: true }));
      }
    }, WAIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [file, page, key, wholeFile]);

  // A removed file takes its picture with it.
  return file ? { ...state, loading: state.key !== key } : { key: "", loading: false };
}
