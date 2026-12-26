import { PDFDocument } from "pdf-lib";
import { copyPagesLinked } from "./copy-pages";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "./load";
import { errors, type AppError } from "@/lib/errors";
import type { OutputFile } from "@/lib/types";

export type ReplacePagesResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

/**
 * Drops the selected pages from `file` and puts every page of `insertFile`
 * where the first dropped page used to be. Builds a new document and copies
 * pages in final order (same approach as reorder, PRD 8.5) so no page index
 * ever shifts underneath us.
 *
 * With several pages selected, the insert lands at the first one: the
 * remaining selected pages are simply removed.
 */
export async function replacePages(
  file: File,
  insertFile: File,
  pagesToReplace: number[],
): Promise<ReplacePagesResult> {
  const unique = [...new Set(pagesToReplace)].sort((a, b) => a - b);
  if (unique.length === 0) {
    return { ok: false, error: errors.emptySelection() };
  }

  const source = await loadPdf(await file.arrayBuffer());
  if (!source.ok) return { ok: false, error: source.error };
  const insert = await loadPdf(await insertFile.arrayBuffer());
  if (!insert.ok) return { ok: false, error: insert.error };

  const pageCount = source.doc.getPageCount();
  if (unique[unique.length - 1] > pageCount) {
    return { ok: false, error: errors.invalidPageRange(pageCount) };
  }

  const removed = new Set(unique);
  const insertAt = unique[0];
  const out = await PDFDocument.create();

  const kept: number[] = [];
  for (let page = 1; page <= pageCount; page++) if (!removed.has(page)) kept.push(page - 1);

  // Kept pages are copied in one call, so links between them still work in the new file.
  const keptPages = await copyPagesLinked(out, source.doc, kept);
  const insertPages = await copyPagesLinked(out, insert.doc, insert.doc.getPageIndices());
  const before = kept.filter((index) => index < insertAt - 1).length;
  for (const page of [...keptPages.slice(0, before), ...insertPages, ...keptPages.slice(before)]) out.addPage(page);

  const output = await savePdfAsOutputFile(out, `${basenameOf(file.name)}-replaced.pdf`, { pagesRemoved: true });
  return { ok: true, output };
}
