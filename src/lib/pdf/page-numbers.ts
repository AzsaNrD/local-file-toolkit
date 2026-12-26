import { StandardFonts } from "pdf-lib";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "./load";
import { displayFrame, placeAtAnchor, type PageAnchorPosition } from "./layout";
import { makeTextStamp } from "./text-stamp";
import { errors, type AppError } from "@/lib/errors";
import type { OutputFile } from "@/lib/types";

export interface PageNumberOptions {
  position: PageAnchorPosition;
  fontSize: number;
  /** "#rrggbb". */
  color: string;
  /** "{n}" becomes the page number, "{total}" the page count, e.g. "Page {n} of {total}". */
  format: string;
  startAt: number;
  skipFirstPage: boolean;
}

export type PageNumberResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

/** Not in the original 11 tools: stamps a running page number onto every page (or every page but the first). */
export async function addPageNumbers(file: File, options: PageNumberOptions): Promise<PageNumberResult> {
  if (!options.format.includes("{n}")) {
    return { ok: false, error: errors.emptySelection("the format needs a {n} placeholder") };
  }

  const bytes = await file.arrayBuffer();
  const loaded = await loadPdf(bytes);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const { doc } = loaded;

  const pages = doc.getPages();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const [index, page] of pages.entries()) {
    if (options.skipFirstPage && index === 0) continue;
    const displayIndex = options.skipFirstPage ? index - 1 : index;
    const pageNumber = options.startAt + displayIndex;
    const text = options.format
      .replace("{n}", String(pageNumber))
      .replace("{total}", String(pages.length));

    const stamp = await makeTextStamp(doc, font, text, options);
    stamp.draw(page, placeAtAnchor(displayFrame(page), options.position, stamp.width, stamp.height));
  }

  const output = await savePdfAsOutputFile(doc, `${basenameOf(file.name)}-numbered.pdf`);
  return { ok: true, output };
}
