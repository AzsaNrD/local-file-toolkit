import type { Span, TextAlign, TextBlock } from "./blocks";
import type { EditFamily } from "./fonts";

/** What changed on a page. Plain data, so undo is a matter of keeping the previous value. */
export interface PageEdits {
  blocks: Record<string, BlockEdit>;
  /** Pictures and drawings the page already had. */
  graphics: Record<string, GraphicEdit>;
  objects: PageObject[];
}

export interface GraphicEdit {
  /** In view space. */
  dx: number;
  dy: number;
  /** Grows from the top left corner, before the move. */
  scale?: number;
  removed?: boolean;
}

export interface BlockEdit {
  /** In view space. */
  dx: number;
  dy: number;
  removed?: boolean;
  /** Resizes the original letters. Only used while the text itself is untouched. */
  scale?: number;
  /** Recolours the original letters. Only used while the text itself is untouched. */
  color?: string;
  text?: RetypedText;
}

export interface RetypedText {
  spans: Span[];
  align: TextAlign;
  /** Set once someone drags the box to another width. */
  width?: number;
}

interface ObjectBase {
  id: string;
}

export interface TextObject extends ObjectBase {
  kind: "text";
  x: number;
  y: number;
  width: number;
  spans: Span[];
  align: TextAlign;
}

export interface ImageObject extends ObjectBase {
  kind: "image";
  x: number;
  y: number;
  width: number;
  height: number;
  file: File;
}

export interface BoxObject extends ObjectBase {
  kind: "rectangle" | "ellipse" | "highlight";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Outline, or null for none. */
  stroke: string | null;
  fill: string | null;
  strokeWidth: number;
}

export interface LineObject extends ObjectBase {
  kind: "line" | "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
}

export interface InkObject extends ObjectBase {
  kind: "ink";
  points: [number, number][];
  stroke: string;
  strokeWidth: number;
}

export type PageObject = TextObject | ImageObject | BoxObject | LineObject | InkObject;

export const NO_EDITS: PageEdits = { blocks: {}, graphics: {}, objects: [] };

export function hasEdits(edits: PageEdits | undefined): edits is PageEdits {
  return Boolean(
    edits &&
      (edits.objects.length > 0 ||
        Object.values(edits.blocks).some(changesBlock) ||
        Object.values(edits.graphics).some(changesGraphic)),
  );
}

export function changesBlock(edit: BlockEdit): boolean {
  return Boolean(
    edit.removed || edit.text || edit.color || edit.dx !== 0 || edit.dy !== 0 || (edit.scale !== undefined && edit.scale !== 1),
  );
}

export function changesGraphic({ dx, dy, scale = 1, removed }: GraphicEdit): boolean {
  return Boolean(removed || dx !== 0 || dy !== 0 || scale !== 1);
}

/** Where a picture or drawing of the page is now. */
export function graphicBox(graphic: Rect, edit?: GraphicEdit): Rect {
  const { dx = 0, dy = 0, scale = 1 } = edit ?? {};
  return { x: graphic.x + dx, y: graphic.y + dy, width: graphic.width * scale, height: graphic.height * scale };
}

/** Resizes it to a new outline of the same shape. */
export function fitGraphic(graphic: Rect, edit: GraphicEdit, to: Rect): GraphicEdit {
  const longest = Math.max(graphic.width, graphic.height);
  const wanted = graphic.width >= graphic.height ? to.width / graphic.width : to.height / graphic.height;
  const scale = Math.max(wanted, Math.min(1, SMALLEST / longest));
  return { ...edit, scale, dx: to.x - graphic.x, dy: to.y - graphic.y };
}

/** Joins neighbours that look the same, and drops empty ones. */
export function tidySpans(spans: Span[]): Span[] {
  const tidy: Span[] = [];
  let previous = "";
  for (const span of spans) {
    if (!span.text) continue;
    const key = JSON.stringify({ ...span, text: "" });
    if (key === previous) tidy[tidy.length - 1] = { ...tidy[tidy.length - 1], text: tidy[tidy.length - 1].text + span.text };
    else tidy.push(span);
    previous = key;
  }
  return tidy;
}

/**
 * Carries the styling over to changed text. Only the part between the common start and the common
 * end was typed, so a bold word elsewhere in the paragraph stays bold.
 */
export function retype(spans: Span[], text: string): Span[] {
  const before = spans.map((span) => span.text).join("");
  if (before === text) return spans;
  const shorter = Math.min(before.length, text.length);
  let start = 0;
  while (start < shorter && before[start] === text[start]) start++;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === text[text.length - 1 - end]) end++;

  const result: Span[] = [];
  const typed = text.slice(start, text.length - end);
  const keepAfter = before.length - end;
  // New letters look like the one before them, or like the replaced ones at the start of a word.
  const model = start > 0 && !(keepAfter > start && /\s/.test(before[start - 1])) ? start - 1 : start;
  let at = 0;
  let inserted = false;
  for (const span of spans) {
    const stop = at + span.text.length;
    if (at < start) result.push({ ...span, text: span.text.slice(0, start - at) });
    if (!inserted && model < stop) {
      result.push({ ...span, rise: span.rise, text: typed });
      inserted = true;
    }
    if (stop > keepAfter) result.push({ ...span, text: span.text.slice(Math.max(0, keepAfter - at)) });
    at = stop;
  }
  if (!inserted && spans.length > 0) result.push({ ...spans[spans.length - 1], text: typed });
  return tidySpans(result);
}

/** The width text wraps at. A single line may grow into the free space beside it. */
export function wrapBox(block: TextBlock, text: RetypedText): { left: number; width: number } {
  if (text.width !== undefined) return { left: block.left, width: text.width };
  if (block.lineCount > 1) return { left: block.left, width: block.width };
  if (text.align === "center") {
    const side = Math.min(block.roomLeft, block.roomRight);
    return { left: block.left - side, width: block.width + 2 * side };
  }
  if (text.align === "right") return { left: block.left - block.roomLeft, width: block.width + block.roomLeft };
  return { left: block.left, width: block.width + block.roomRight };
}

/** The look most of the letters share: what the panel shows for a mixed selection. */
export function mainStyle(spans: Span[]): Span {
  return spans.reduce((best, span) => (span.text.trim().length > best.text.trim().length ? span : best));
}

/** The text of a block as it stands now, with a recolour or resize worked in. */
export function currentSpans(block: TextBlock, edit?: BlockEdit): Span[] {
  if (edit?.text) return edit.text.spans;
  const scale = edit?.scale ?? 1;
  return block.spans.map((span) => ({
    ...span,
    size: span.size * scale,
    rise: span.rise * scale,
    ...(edit?.color ? { color: edit.color, fill: null } : {}),
  }));
}

export interface StyleChange {
  /** "original" goes back to the font of the PDF. */
  family?: EditFamily | "original";
  bold?: boolean;
  italic?: boolean;
  size?: number;
  color?: string;
  align?: TextAlign;
}

export function restyleSpans(spans: Span[], change: StyleChange, original?: Span): Span[] {
  const ratio = change.size ? change.size / mainStyle(spans).size : 1;
  return tidySpans(
    spans.map((span) => {
      const next = { ...span, size: span.size * ratio, rise: span.rise * ratio };
      if (change.color) Object.assign(next, { color: change.color, fill: null });
      if (change.family === "original" && original) {
        const { source, family, bold, italic, stretch, slant, outline } = original;
        Object.assign(next, { source, family, bold, italic, stretch, slant, outline });
      } else if (change.family) {
        Object.assign(next, { source: null, family: change.family, stretch: 1, slant: 0, outline: 0 });
      }
      if (change.bold !== undefined) Object.assign(next, { source: null, bold: change.bold, outline: 0 });
      if (change.italic !== undefined) Object.assign(next, { source: null, italic: change.italic, slant: 0 });
      return next;
    }),
  );
}

export function restyleBlock(block: TextBlock, edit: BlockEdit, change: StyleChange): BlockEdit {
  const typed = edit.text ?? change.family ?? change.bold ?? change.italic ?? change.align;
  if (typed === undefined) {
    // Size and colour alone keep the letters of the PDF, whatever script they are in.
    const scale = change.size ? change.size / mainStyle(block.spans).size : edit.scale;
    return { ...edit, scale, color: change.color ?? edit.color };
  }
  const { dx, dy } = edit;
  return {
    dx,
    dy,
    text: {
      ...edit.text,
      spans: restyleSpans(currentSpans(block, edit), change, block.spans[0]),
      align: change.align ?? edit.text?.align ?? block.align,
    },
  };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Text height depends on its line breaks, so it comes from the last drawing of the page. */
export function objectBounds(object: PageObject, textHeight = 0): Rect {
  switch (object.kind) {
    case "text":
      return { x: object.x, y: object.y, width: object.width, height: textHeight || mainStyle(object.spans).size * 1.25 };
    case "line":
    case "arrow":
      return around([
        [object.x1, object.y1],
        [object.x2, object.y2],
      ]);
    case "ink":
      return around(object.points);
    default:
      return { x: object.x, y: object.y, width: object.width, height: object.height };
  }
}

function around(points: [number, number][]): Rect {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function moveObject(object: PageObject, dx: number, dy: number): PageObject {
  switch (object.kind) {
    case "line":
    case "arrow":
      return { ...object, x1: object.x1 + dx, y1: object.y1 + dy, x2: object.x2 + dx, y2: object.y2 + dy };
    case "ink":
      return { ...object, points: object.points.map(([x, y]) => [x + dx, y + dy]) };
    default:
      return { ...object, x: object.x + dx, y: object.y + dy };
  }
}

export const SMALLEST = 4;

/** Fits an object into a new outline. Pictures keep their shape; text only takes the width. */
export function fitObject(object: PageObject, to: Rect, from: Rect): PageObject {
  const width = Math.max(SMALLEST, to.width);
  const height = Math.max(SMALLEST, to.height);
  const mapX = (x: number) => to.x + (from.width ? ((x - from.x) / from.width) * to.width : 0);
  const mapY = (y: number) => to.y + (from.height ? ((y - from.y) / from.height) * to.height : 0);
  switch (object.kind) {
    case "text":
      return { ...object, x: to.x, width: Math.max(2 * mainStyle(object.spans).size, to.width) };
    case "image":
      return { ...object, x: to.x, y: to.y, width, height: (width * object.height) / object.width };
    case "line":
    case "arrow":
      return { ...object, x1: mapX(object.x1), y1: mapY(object.y1), x2: mapX(object.x2), y2: mapY(object.y2) };
    case "ink":
      return { ...object, points: object.points.map(([x, y]) => [mapX(x), mapY(y)]) };
    default:
      return { ...object, x: to.x, y: to.y, width, height };
  }
}

export function countChanges(pages: Record<number, PageEdits>): { changes: number; pages: number } {
  const edited = Object.values(pages).filter(hasEdits);
  const changes = edited.reduce(
    (sum, edits) =>
      sum +
      edits.objects.length +
      Object.values(edits.blocks).filter(changesBlock).length +
      Object.values(edits.graphics).filter(changesGraphic).length,
    0,
  );
  return { changes, pages: edited.length };
}
