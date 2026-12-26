import { degrees, type PDFImage, type PDFPage } from "pdf-lib";
import { displayFrame, placeCentered } from "./layout";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "./load";
import { errors, type AppError } from "@/lib/errors";
import type { OutputFile } from "@/lib/types";

export type SignTarget =
  | { kind: "all" }
  | { kind: "last" }
  | { kind: "first" }
  /** 1-based page number. */
  | { kind: "page"; pageNumber: number };

export interface SignOptions {
  imageBytes: ArrayBuffer;
  imageMimeType: "image/png" | "image/jpeg";
  target: SignTarget;
  /** Center of the signature as a fraction of the page as it is displayed, measured from the top-left. */
  centerX: number;
  centerY: number;
  /** Signature width as a fraction of the displayed page width. */
  widthFraction: number;
}

export type SignResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Draws the image upright at the chosen spot on the page as the viewer shows it. */
function placeSignature(page: PDFPage, image: PDFImage, options: SignOptions): void {
  const frame = displayFrame(page);
  const width = frame.width * options.widthFraction;
  const height = width * (image.height / image.width);

  // Keep the whole signature on the page even if the saved position sits near an edge.
  const centerU = clamp(options.centerX * frame.width, width / 2, frame.width - width / 2);
  const centerV = clamp((1 - options.centerY) * frame.height, height / 2, frame.height - height / 2);

  const at = placeCentered(frame, centerU, centerV, width, height);
  page.drawImage(image, { x: at.x, y: at.y, width, height, rotate: degrees(at.rotate) });
}

/** Not in the PRD: places a picture of a signature on one or all pages. A visual mark, not a cryptographic signature. */
export async function signPdf(file: File, options: SignOptions): Promise<SignResult> {
  const loaded = await loadPdf(await file.arrayBuffer());
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const { doc } = loaded;

  const pageCount = doc.getPageCount();
  let pageIndexes: number[];
  switch (options.target.kind) {
    case "all":
      pageIndexes = Array.from({ length: pageCount }, (_, index) => index);
      break;
    case "first":
      pageIndexes = [0];
      break;
    case "last":
      pageIndexes = [pageCount - 1];
      break;
    case "page":
      if (options.target.pageNumber < 1 || options.target.pageNumber > pageCount) {
        return { ok: false, error: errors.invalidPageRange(pageCount) };
      }
      pageIndexes = [options.target.pageNumber - 1];
      break;
  }

  let image: PDFImage;
  try {
    image =
      options.imageMimeType === "image/png"
        ? await doc.embedPng(options.imageBytes)
        : await doc.embedJpg(options.imageBytes);
  } catch (thrown) {
    return {
      ok: false,
      error: errors.corruptFile(thrown instanceof Error ? thrown.message : String(thrown)),
    };
  }

  for (const index of pageIndexes) placeSignature(doc.getPage(index), image, options);

  const output = await savePdfAsOutputFile(doc, `${basenameOf(file.name)}-signed.pdf`);
  return { ok: true, output };
}
