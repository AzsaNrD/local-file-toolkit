import { PDFDocument, PDFName, degrees, rgb, type PDFEmbeddedPage, type PDFPage } from "pdf-lib";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "./load";
import { displayFrame, placeCentered, type DisplayFrame } from "./layout";
import { errors, type AppError } from "@/lib/errors";
import type { OutputFile } from "@/lib/types";

export type PaperSize = "a4" | "f4" | "a3" | "letter";
export type PagesPerSheet = 2 | 4 | 6 | 9;

export type PrintLayoutOptions = {
  paper: PaperSize;
  /** A thin line around each page. */
  frame: boolean;
} & ({ mode: "grid"; perSheet: PagesPerSheet } | { mode: "booklet" });

export type PrintLayoutResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

/** Portrait width and height in points. */
const PAPER: Record<PaperSize, [number, number]> = {
  a4: [595.28, 841.89],
  // Folio as sold in Indonesia: 215 x 330 mm.
  f4: [609.45, 935.43],
  a3: [841.89, 1190.55],
  letter: [612, 792],
};

/** Most printers cannot print the outer few millimetres of a sheet. */
const SHEET_MARGIN = 18;
const GAP = 10;

const GRIDS: Record<PagesPerSheet, [number, number]> = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] };

interface Sheet {
  width: number;
  height: number;
  columns: number;
  rows: number;
}

/** Turns the sheet and the grid whichever way shows this shape of page the largest. */
export function chooseSheet(perSheet: PagesPerSheet, paper: PaperSize, pageWidth: number, pageHeight: number): Sheet {
  const [short, long] = PAPER[paper];
  const [many, few] = GRIDS[perSheet];
  const candidates: Sheet[] = [
    { width: short, height: long, columns: few, rows: many },
    { width: short, height: long, columns: many, rows: few },
    { width: long, height: short, columns: many, rows: few },
    { width: long, height: short, columns: few, rows: many },
  ];
  const scaleOn = (sheet: Sheet) => {
    const cell = cellSize(sheet);
    return Math.min(cell.width / pageWidth, cell.height / pageHeight);
  };
  return candidates.reduce((best, sheet) => (scaleOn(sheet) > scaleOn(best) + 1e-6 ? sheet : best));
}

function cellSize(sheet: Sheet): { width: number; height: number } {
  return {
    width: (sheet.width - 2 * SHEET_MARGIN - (sheet.columns - 1) * GAP) / sheet.columns,
    height: (sheet.height - 2 * SHEET_MARGIN - (sheet.rows - 1) * GAP) / sheet.rows,
  };
}

/**
 * The left and right page on each printed side, as 0-based page numbers with null for a blank.
 * Sides alternate front and back, for paper printed on both sides, stacked, and folded once.
 */
export function bookletSides(pageCount: number): [number | null, number | null][] {
  const total = Math.ceil(pageCount / 4) * 4;
  const page = (index: number) => (index < pageCount ? index : null);
  const sides: [number | null, number | null][] = [];
  for (let first = 0; first < total / 2; first += 2) {
    sides.push([page(total - 1 - first), page(first)]);
    sides.push([page(first + 1), page(total - 2 - first)]);
  }
  return sides;
}

/** How many printed sides the result has, for the readout before the tool runs. */
export function countSides(pageCount: number, options: PrintLayoutOptions): number {
  return options.mode === "booklet" ? Math.ceil(pageCount / 4) * 2 : Math.ceil(pageCount / options.perSheet);
}

const UNROTATED: DisplayFrame = {
  width: 0,
  height: 0,
  rotation: 0,
  box: { x: 0, y: 0, width: 0, height: 0 },
  toPage: (u, v) => ({ x: u, y: v }),
};

interface Tile {
  /** Missing for a page with nothing on it. */
  embedded?: PDFEmbeddedPage;
  frame: DisplayFrame;
}

function drawTile(
  sheet: PDFPage,
  tile: Tile,
  cell: { x: number; y: number; width: number; height: number },
  options: { frame: boolean; align: "left" | "center" | "right" },
): void {
  const { frame, embedded } = tile;
  const scale = Math.min(cell.width / frame.width, cell.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  const slack = cell.width - width;
  const left = cell.x + (options.align === "left" ? 0 : options.align === "right" ? slack : slack / 2);
  const bottom = cell.y + (cell.height - height) / 2;

  if (embedded) {
    const drawnWidth = frame.box.width * scale;
    const drawnHeight = frame.box.height * scale;
    // An embedded page loses its rotation setting, so it is turned by hand.
    const at = placeCentered(UNROTATED, left + width / 2, bottom + height / 2, drawnWidth, drawnHeight, -frame.rotation);
    sheet.drawPage(embedded, { x: at.x, y: at.y, width: drawnWidth, height: drawnHeight, rotate: degrees(at.rotate) });
  }
  if (options.frame) {
    sheet.drawRectangle({ x: left, y: bottom, width, height, borderWidth: 0.5, borderColor: rgb(0.55, 0.55, 0.55) });
  }
}

/** Filled-in form answers live outside the page content, so they are written into it first. */
async function loadFlattened(bytes: ArrayBuffer): ReturnType<typeof loadPdf> {
  const loaded = await loadPdf(bytes);
  if (!loaded.ok || !loaded.doc.catalog.has(PDFName.of("AcroForm"))) return loaded;
  try {
    loaded.doc.getForm().flatten();
    return loaded;
  } catch {
    // A form pdf-lib cannot flatten may be half changed by now: start again without its answers.
    return loadPdf(bytes);
  }
}

/** Puts several pages on each sheet, or orders them two by two for a folded booklet. */
export async function layOutForPrint(
  file: File,
  options: PrintLayoutOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<PrintLayoutResult> {
  const loaded = await loadFlattened(await file.arrayBuffer());
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const source = loaded.doc;
  await source.flush();

  const pages = source.getPages();
  const frames = pages.map(displayFrame);
  const withContent = pages.map((_, index) => index).filter((index) => pages[index].node.Contents());
  const out = await PDFDocument.create();

  let embedded: PDFEmbeddedPage[];
  try {
    embedded = await out.embedPages(
      withContent.map((index) => pages[index]),
      withContent.map((index) => {
        const { x, y, width, height } = frames[index].box;
        return { left: x, bottom: y, right: x + width, top: y + height };
      }),
    );
  } catch (thrown) {
    return { ok: false, error: errors.conversionFailed(String(thrown)) };
  }
  const tiles: Tile[] = frames.map((frame) => ({ frame }));
  withContent.forEach((index, position) => (tiles[index].embedded = embedded[position]));

  if (options.mode === "booklet") {
    const [height, width] = PAPER[options.paper];
    const half = { width: width / 2 - SHEET_MARGIN, height: height - 2 * SHEET_MARGIN };
    const sides = bookletSides(pages.length);
    for (const [index, [left, right]] of sides.entries()) {
      const sheet = out.addPage([width, height]);
      // Both pages sit against the fold, the way a book opens.
      if (left !== null) {
        drawTile(sheet, tiles[left], { x: SHEET_MARGIN, y: SHEET_MARGIN, ...half }, { frame: options.frame, align: "right" });
      }
      if (right !== null) {
        drawTile(sheet, tiles[right], { x: width / 2, y: SHEET_MARGIN, ...half }, { frame: options.frame, align: "left" });
      }
      onProgress?.(index + 1, sides.length);
    }
  } else {
    const layout = chooseSheet(options.perSheet, options.paper, frames[0].width, frames[0].height);
    const cell = cellSize(layout);
    const sheetCount = Math.ceil(pages.length / options.perSheet);
    for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex++) {
      const sheet = out.addPage([layout.width, layout.height]);
      const start = sheetIndex * options.perSheet;
      for (const [slot, tile] of tiles.slice(start, start + options.perSheet).entries()) {
        const column = slot % layout.columns;
        const row = Math.floor(slot / layout.columns);
        const x = SHEET_MARGIN + column * (cell.width + GAP);
        const y = layout.height - SHEET_MARGIN - cell.height - row * (cell.height + GAP);
        drawTile(sheet, tile, { x, y, ...cell }, { frame: options.frame, align: "center" });
      }
      onProgress?.(sheetIndex + 1, sheetCount);
    }
  }

  const suffix = options.mode === "booklet" ? "booklet" : `${options.perSheet}-per-sheet`;
  const output = await savePdfAsOutputFile(out, `${basenameOf(file.name)}-${suffix}.pdf`);
  return { ok: true, output };
}
