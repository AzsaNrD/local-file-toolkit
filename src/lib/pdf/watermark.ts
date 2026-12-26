import { StandardFonts, degrees } from "pdf-lib";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "./load";
import { displayFrame, placeAtAnchor, type PageAnchorPosition } from "./layout";
import { makeTextStamp } from "./text-stamp";
import { errors, type AppError } from "@/lib/errors";
import type { OutputFile } from "@/lib/types";

export type WatermarkPosition = PageAnchorPosition;

interface WatermarkCommon {
  position: WatermarkPosition;
  /** 0 (invisible) to 1 (opaque). */
  opacity: number;
  rotationDegrees: number;
}

export interface TextWatermarkOptions extends WatermarkCommon {
  mode: "text";
  text: string;
  fontSize: number;
  /** "#rrggbb". */
  color: string;
}

export interface ImageWatermarkOptions extends WatermarkCommon {
  mode: "image";
  imageBytes: ArrayBuffer;
  imageMimeType: string;
  /** Rendered width as a percentage of the page's own width. */
  widthPercent: number;
}

export type WatermarkOptions = TextWatermarkOptions | ImageWatermarkOptions;

export type WatermarkResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

/** PRD-style extension (not in the original 11 tools): stamps text or an image onto every page. */
export async function addWatermark(file: File, options: WatermarkOptions): Promise<WatermarkResult> {
  const bytes = await file.arrayBuffer();
  const loaded = await loadPdf(bytes);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const { doc } = loaded;

  if (options.mode === "text") {
    if (!options.text.trim()) return { ok: false, error: errors.emptySelection("empty watermark text") };
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const stamp = await makeTextStamp(doc, font, options.text, { ...options, bold: true });
    for (const page of doc.getPages()) {
      const at = placeAtAnchor(displayFrame(page), options.position, stamp.width, stamp.height, options.rotationDegrees);
      stamp.draw(page, at, options.opacity);
    }
  } else {
    const image =
      options.imageMimeType === "image/png"
        ? await doc.embedPng(options.imageBytes)
        : await doc.embedJpg(options.imageBytes);
    for (const page of doc.getPages()) {
      const frame = displayFrame(page);
      const width = frame.width * (options.widthPercent / 100);
      const height = width * (image.height / image.width);
      const at = placeAtAnchor(frame, options.position, width, height, options.rotationDegrees);
      page.drawImage(image, { x: at.x, y: at.y, width, height, opacity: options.opacity, rotate: degrees(at.rotate) });
    }
  }

  const output = await savePdfAsOutputFile(doc, `${basenameOf(file.name)}-watermarked.pdf`);
  return { ok: true, output };
}
