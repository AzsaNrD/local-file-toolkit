import type { PageViewport } from "pdfjs-dist";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import { fromPdfJsError, type AppError } from "@/lib/errors";
import type { RedactBox } from "./redact";

export interface TextMatches {
  /** Boxes over every match, by page number, in the fractions `redactPdf` takes. */
  boxes: Record<number, RedactBox[]>;
  matchCount: number;
  /** Pages with no text at all, usually scans, where a search can never find anything. */
  pagesWithoutText: number[];
}

export type FindTextResult = { ok: true; matches: TextMatches } | { ok: false; error: AppError };

interface Piece {
  item: TextItem;
  /** Where this item's text starts in the joined page text. */
  start: number;
}

/** Any amount of white space in the search matches any amount on the page, line breaks included. */
function searchPattern(query: string): RegExp {
  const words = query.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(words.join("\\s+"), "giu");
}

/** One searchable string per page: a phrase is often split over several items, even inside a word. */
function joinItems(content: TextContent): { text: string; pieces: Piece[] } {
  const pieces: Piece[] = [];
  let text = "";
  for (const item of content.items) {
    if (!("str" in item)) continue;
    if (item.str) pieces.push({ item, start: text.length });
    text += item.str;
    if (item.hasEOL) text += "\n";
  }
  return { text, pieces };
}

function boxFor(
  item: TextItem,
  from: number,
  to: number,
  content: TextContent,
  viewport: PageViewport,
  measure: CanvasRenderingContext2D,
): RedactBox {
  const [a, b, c, d, originX, originY] = item.transform as number[];
  const style = content.styles[item.fontName];
  const size = Math.hypot(c, d) || item.height || 1;
  let start = 0;
  let end = item.width;

  // The file gives the width of the whole item, not of each letter, so a part of it is measured
  // with a similar font and padded. Right-to-left text is covered whole: its letters run the other way.
  const partial = from > 0 || to < item.str.length;
  if (partial && item.dir !== "rtl" && !style?.vertical) {
    measure.font = `100px ${style?.fontFamily ?? "sans-serif"}`;
    const total = measure.measureText(item.str).width || 1;
    const at = (index: number) => (measure.measureText(item.str.slice(0, index)).width / total) * item.width;
    if (from > 0) start = at(from) - size * 0.2;
    if (to < item.str.length) end = at(to) + size * 0.2;
  }

  const run = Math.hypot(a, b) || 1;
  const along = { x: a / run, y: b / run };
  const up = { x: c / size, y: d / size };
  const [low, high] = style?.vertical ? [-item.height, 0] : [-size * 0.28, size * 1.02];
  const [left, right] = style?.vertical ? [-size * 0.6, size * 0.6] : [start - size * 0.05, end + size * 0.05];

  const corners = [
    [left, low],
    [left, high],
    [right, low],
    [right, high],
  ].map(([u, v]) =>
    viewport.convertToViewportPoint(originX + along.x * u + up.x * v, originY + along.y * u + up.y * v),
  );
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const xs = corners.map(([x]) => clamp(x / viewport.width));
  const ys = corners.map(([, y]) => clamp(y / viewport.height));
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Finds every place a word or phrase appears, ignoring upper and lower case. */
export async function findText(file: File, query: string): Promise<FindTextResult> {
  try {
    const { loadPdfForThumbnails } = await import("./thumbnails");
    const pdf = await loadPdfForThumbnails(await file.arrayBuffer());
    const measure = document.createElement("canvas").getContext("2d");
    if (!measure) throw new Error("2D canvas context unavailable");

    const pattern = searchPattern(query);
    const matches: TextMatches = { boxes: {}, matchCount: 0, pagesWithoutText: [] };
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const { text, pieces } = joinItems(content);
      if (text.trim() === "") matches.pagesWithoutText.push(pageNumber);

      for (const match of text.matchAll(pattern)) {
        matches.matchCount++;
        const matchEnd = match.index + match[0].length;
        for (const { item, start } of pieces) {
          const from = Math.max(0, match.index - start);
          const to = Math.min(item.str.length, matchEnd - start);
          if (from >= to || item.str.slice(from, to).trim() === "") continue;
          (matches.boxes[pageNumber] ??= []).push(boxFor(item, from, to, content, viewport, measure));
        }
      }
      page.cleanup();
    }
    await pdf.loadingTask.destroy();
    return { ok: true, matches };
  } catch (thrown) {
    return { ok: false, error: fromPdfJsError(thrown) };
  }
}
