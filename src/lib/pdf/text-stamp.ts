import { degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";
import { canvasToBlob } from "@/lib/image/resize";
import { hexToRgbUnit, type Placement } from "./layout";

export interface TextStampStyle {
  fontSize: number;
  /** "#rrggbb". */
  color: string;
  bold?: boolean;
}

export interface TextStamp {
  width: number;
  height: number;
  draw: (page: PDFPage, at: Placement, opacity?: number) => void;
}

const PIXELS_PER_POINT = 4;
const MAX_CANVAS_SIDE = 8000;

/**
 * The fonts built into every PDF reader only cover Western European letters. Text outside them
 * (Arabic, Chinese, check marks) is drawn with this computer's own fonts and placed as a picture.
 */
async function pictureStamp(doc: PDFDocument, text: string, style: TextStampStyle): Promise<TextStamp> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas context unavailable");
  const fontFor = (size: number) => `${style.bold ? "bold " : ""}${size}px Helvetica, Arial, sans-serif`;

  context.font = fontFor(style.fontSize);
  const measured = context.measureText(text).width;
  const scale = Math.min(PIXELS_PER_POINT, MAX_CANVAS_SIDE / Math.max(1, measured));
  // Tall enough for scripts with marks above and below the line.
  const heightPt = style.fontSize * 1.5;
  canvas.width = Math.max(1, Math.ceil(measured * scale));
  canvas.height = Math.max(1, Math.ceil(heightPt * scale));
  context.font = fontFor(style.fontSize * scale);
  context.fillStyle = style.color;
  context.textBaseline = "middle";
  context.fillText(text, 0, canvas.height / 2);

  const png = await canvasToBlob(canvas, "image/png");
  const image = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
  canvas.width = 0;
  canvas.height = 0;

  return {
    width: measured,
    height: heightPt,
    draw: (page, at, opacity) =>
      page.drawImage(image, { x: at.x, y: at.y, width: measured, height: heightPt, rotate: degrees(at.rotate), opacity }),
  };
}

/** Prepares one line of text for stamping: real, selectable text when the font can write it. */
export async function makeTextStamp(
  doc: PDFDocument,
  font: PDFFont,
  text: string,
  style: TextStampStyle,
): Promise<TextStamp> {
  try {
    font.encodeText(text);
  } catch {
    return pictureStamp(doc, text, style);
  }
  const { r, g, b } = hexToRgbUnit(style.color);
  return {
    width: font.widthOfTextAtSize(text, style.fontSize),
    height: font.heightAtSize(style.fontSize, { descender: false }),
    draw: (page, at, opacity) =>
      page.drawText(text, {
        x: at.x,
        y: at.y,
        size: style.fontSize,
        font,
        color: rgb(r, g, b),
        rotate: degrees(at.rotate),
        opacity,
      }),
  };
}
