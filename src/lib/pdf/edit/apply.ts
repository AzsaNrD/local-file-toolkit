import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, type PDFDocument, type PDFFont, type PDFObject, type PDFPage } from "pdf-lib";
import { hexToRgbUnit } from "../layout";
import { fromFrame, type Span, type TextBlock } from "./blocks";
import {
  joinBytes,
  listShows,
  readPageStream,
  replaceRanges,
  toBytes,
  type Replacement,
  type ShowOperator,
  type ShowSite,
  type StreamNode,
} from "./content-stream";
import { changesBlock, changesGraphic, graphicBox, wrapBox, type BlockEdit, type PageEdits, type PageObject } from "./edits";
import { FontBox, type FontFace, type FontLoader } from "./fonts";
import { findGraphics, invert, placeGraphics, stillDraws, type NodeChange } from "./graphics";
import { fontRefOf, multiply, type Matrix, type PageFont, type PageRuns, type TextRun } from "./text-runs";
import { typeset, type Glyph, type PlacedText } from "./typeset";

export interface FrameBox {
  angle: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ApplyReport {
  /** Where every changed block and added text ended up, by id. */
  boxes: Record<string, FrameBox>;
  /** Text now reaches further down than the free space under it. */
  overflow: string[];
  /** Written with a bundled font because the PDF's own font lacks some of the letters. */
  substituted: string[];
  /** Letters no font here can write. They are left out of the page. */
  missing: string[];
}

const N = (name: string) => PDFName.of(name);
const num = (value: number) => (Math.abs(value) < 5e-6 ? "0" : String(Number(value.toFixed(5))));
const nums = (...values: number[]) => values.map(num).join(" ");
const hexOf = (codes: number[], bytes: number) =>
  `<${codes.map((code) => code.toString(16).padStart(bytes * 2, "0")).join("")}>`;

function rgbOf(color: string): string {
  const { r, g, b } = hexToRgbUnit(color);
  return nums(r, g, b);
}

/** Adds entries to a resource list that belongs to one page or form alone. */
class Resources {
  private readonly doc: PDFDocument;
  private readonly dict: PDFDict;
  private readonly owned = new Map<string, PDFDict>();
  private readonly names = new Map<string, string>();

  constructor(doc: PDFDocument, owner: PDFDict, current: PDFDict | undefined) {
    this.doc = doc;
    this.dict = current ? current.clone(doc.context) : doc.context.obj({});
    owner.set(N("Resources"), this.dict);
  }

  /** The same `key` gives the same name back. */
  add(category: "Font" | "XObject" | "ExtGState", key: string, value: PDFRef | PDFDict): string {
    const known = this.names.get(`${category} ${key}`);
    if (known) return known;
    const list = this.own(category);
    let count = 1;
    while (list.has(N(`Edit${count}`))) count++;
    list.set(N(`Edit${count}`), value);
    this.names.set(`${category} ${key}`, `Edit${count}`);
    return `Edit${count}`;
  }

  set(category: "Pattern", name: string, value: PDFObject): void {
    this.own(category).set(N(name), this.doc.context.register(value));
  }

  remove(category: "XObject", name: string): void {
    this.own(category).delete(N(name));
  }

  /** The list itself may be shared with other pages, so a copy is changed. */
  private own(category: string): PDFDict {
    let list = this.owned.get(category);
    if (!list) {
      const existing = this.dict.lookup(N(category));
      list = existing instanceof PDFDict ? existing.clone(this.doc.context) : this.doc.context.obj({});
      this.dict.set(N(category), list);
      this.owned.set(category, list);
    }
    return list;
  }
}

/** The instruction with some letters taken out. Everything after it stays where it was. */
function withoutLetters(show: ShowOperator, run: TextRun, removed: Set<number>, bytes: Uint8Array): string {
  const count = run.glyphs.length;
  const perLetter = count > 0 ? show.codes.length / count : 0;
  const parts: string[] = [];
  let shift = 0;
  let codes: number[] = [];
  const flushCodes = () => {
    if (codes.length > 0) parts.push(hexOf(codes, 1));
    codes = [];
  };
  const flushShift = () => {
    if (Math.abs(shift) > 5e-6) parts.push(num(shift));
    shift = 0;
  };
  run.glyphs.forEach((glyph, index) => {
    if (glyph.shift !== 0 || removed.has(index)) flushCodes();
    shift += glyph.shift;
    if (removed.has(index)) {
      shift -= glyph.step;
    } else {
      flushShift();
      codes.push(...show.codes.subarray(index * perLetter, (index + 1) * perLetter));
    }
  });
  flushCodes();
  shift += run.trailing;
  flushShift();

  const text = `[${parts.join(" ")}] TJ`;
  if (show.op === "'") return `T* ${text}`;
  if (show.op === '"') {
    const [word, letter] = show.args.map(([start, end]) => String.fromCharCode(...bytes.subarray(start, end)));
    return `${word} Tw ${letter} Tc T* ${text}`;
  }
  return text;
}

interface Removal {
  /** What each touched text instruction becomes. */
  shows: Map<ShowOperator, string>;
  /** Marked content of the page itself that new text takes over: see `adoptTag`. */
  adopted: Set<number>;
  graphics: Map<StreamNode, NodeChange>;
}

/** Rewrites one stream. Null when nothing in it, or in the forms it draws, changes. */
function rewrite(doc: PDFDocument, node: StreamNode, removal: Removal, owner: () => Resources): Uint8Array | null {
  const graphics = removal.graphics.get(node);
  const replacements: Replacement[] = [...(graphics?.replacements ?? [])];
  const touched = new Set<number>();
  for (const show of node.shows) {
    const text = removal.shows.get(show);
    if (text === undefined) continue;
    replacements.push({ start: show.start, end: show.end, text });
    for (const mark of show.marks) touched.add(mark);
  }
  node.marks.forEach((mark, index) => {
    if (node.stream === null && removal.adopted.has(index)) {
      replacements.push({ start: mark.start, end: mark.end, text: "/Artifact BMC" });
    } else if (touched.has(index) && mark.hidesText) {
      // This tag repeats the words it wraps for copying and screen readers.
      const text = mark.mcid === null ? `/${mark.tag} BMC` : `/${mark.tag} <</MCID ${mark.mcid}>> BDC`;
      replacements.push({ start: mark.start, end: mark.end, text });
    }
  });

  for (const form of node.forms) {
    if (!form.child?.stream) continue;
    const { child } = form;
    const dict = child.stream!.dict.clone(doc.context);
    let own: Resources | null = null;
    const bytes = rewrite(doc, child, removal, () => (own ??= new Resources(doc, dict, child.resources)));
    if (!bytes) continue;
    // Other pages may draw the same form, so this page gets a changed copy.
    const moved = removal.graphics.get(child);
    const content = moved?.moved
      ? joinBytes([
          toBytes(`${"q ".repeat(1 + child.missingSaves)}${moved.frame?.clip ?? ""}\n`),
          bytes,
          toBytes(`\n${"Q ".repeat(1 + child.unclosedSaves)}`),
        ])
      : bytes;
    if (moved?.frame) dict.set(N("BBox"), doc.context.obj(moved.frame.bbox));
    const copy = doc.context.flateStream(content);
    for (const [key, value] of dict.entries()) {
      if (![N("Filter"), N("DecodeParms"), N("Length")].includes(key)) copy.dict.set(key, value);
    }
    const name = owner().add("XObject", `form ${form.start}`, doc.context.register(copy));
    replacements.push({ start: form.start, end: form.end, text: `/${name} Do` });
  }
  if (graphics) {
    for (const [name, pattern] of graphics.patterns) owner().set("Pattern", name, pattern);
    const gone = new Set(graphics.dropped.map(({ start }) => start));
    // A deleted picture should not stay behind in the file.
    for (const { name } of graphics.dropped) if (!stillDraws(node, name, gone)) owner().remove("XObject", name);
  }
  return replacements.length > 0 ? replaceRanges(node.bytes, replacements) : null;
}

/** The tag tree can repeat the words of a page. Tags of changed text lose that copy. */
function forgetTaggedText(doc: PDFDocument, page: PDFRef, mcids: Set<number>): void {
  const root = doc.catalog.lookup(N("StructTreeRoot"));
  if (!(root instanceof PDFDict) || mcids.size === 0) return;
  const seen = new Set<PDFDict>();

  function touches(element: PDFDict, inherited: PDFObject | undefined): boolean {
    if (seen.has(element)) return false;
    seen.add(element);
    const own = element.get(N("Pg")) ?? inherited;
    const kids = element.lookup(N("K"));
    let hit = false;
    for (const kid of kids instanceof PDFArray ? kids.asArray() : kids ? [kids] : []) {
      const value = doc.context.lookup(kid);
      if (value instanceof PDFNumber) {
        hit = (own === page && mcids.has(value.asNumber())) || hit;
      } else if (value instanceof PDFDict) {
        const id = value.lookup(N("MCID"));
        if (id instanceof PDFNumber) hit = ((value.get(N("Pg")) ?? own) === page && mcids.has(id.asNumber())) || hit;
        else hit = touches(value, own) || hit;
      }
    }
    if (hit) for (const key of ["ActualText", "Alt", "E", "T"]) element.delete(N(key));
    return hit;
  }
  touches(root, undefined);
}

type Ink =
  | { kind: "own"; font: PageFont; style: Span }
  | { kind: "face"; font: PDFFont; style: Span; stretch: number };

/** `code` is null for a space the font does not have: the gap is left open instead. */
type InkGlyph = Glyph<Ink> & { code: number | null };

const SPACE_WIDTH = 0.25;
const LONGEST_JOINED = 3;

function ownLetters(span: Span, font: PageFont): InkGlyph[] | null {
  if (font.bytesPerCode === 0) return null;
  const ink: Ink = { kind: "own", font, style: span };
  const em = span.size * span.stretch;
  const glyphs: InkGlyph[] = [];
  for (let i = 0; i < span.text.length; ) {
    if (span.text[i] === "\n") {
      glyphs.push({ text: "\n", width: 0, ink, code: null });
      i++;
      continue;
    }
    let length = Math.min(LONGEST_JOINED, span.text.length - i);
    while (length > 0 && !Object.hasOwn(font.letters, span.text.slice(i, i + length))) length--;
    if (length === 0) {
      if (span.text[i] !== " ") return null;
      glyphs.push({ text: " ", width: SPACE_WIDTH * em, ink, code: null });
      i++;
      continue;
    }
    const text = span.text.slice(i, i + length);
    const letter = font.letters[text];
    glyphs.push({ text, width: letter.width * em, ink, code: letter.code });
    i += length;
  }
  return glyphs;
}

/** How much wider the PDF's own font is than its stand-in, so a line keeps about the same length. */
async function stretchFor(font: PageFont, face: FontFace, fonts: FontBox): Promise<number> {
  const letters = Object.entries(font.letters).filter(([text, { width }]) => /^[\p{L}\p{N}]$/u.test(text) && width > 0);
  let own = 0;
  let other = 0;
  for (const [text, { width }] of letters) {
    const { parts } = await fonts.split(text, face);
    if (parts.length === 0) continue;
    own += width;
    other += parts[0].font.widthOfTextAtSize(text, 1);
  }
  const ratio = other > 0 ? own / other : 1;
  return Math.abs(ratio - 1) < 0.02 ? 1 : Math.min(1.2, Math.max(0.85, ratio));
}

async function prepare(
  spans: Span[],
  page: PageRuns,
  fonts: FontBox,
): Promise<{ glyphs: InkGlyph[]; substituted: boolean; missing: string[] }> {
  // One missing letter moves everything in that font over, so a word never mixes two fonts.
  const incomplete = new Set<string>();
  for (const span of spans) {
    if (span.source && !ownLetters(span, page.fonts[span.source])) incomplete.add(span.source);
  }

  const glyphs: InkGlyph[] = [];
  const missing: string[] = [];
  const lost = new Set<Span>();
  for (const span of spans) {
    const source = span.source ? page.fonts[span.source] : null;
    if (source && !incomplete.has(source.key)) {
      glyphs.push(...ownLetters(span, source)!);
      continue;
    }
    if (source) lost.add(span);
    const extra = source ? await stretchFor(source, span, fonts) : 1;
    const inks = new Map<PDFFont, Ink>();
    for (const line of span.text.split(/(\n)/)) {
      if (line === "\n") {
        const ink: Ink = glyphs.at(-1)?.ink ?? { kind: "own", font: source!, style: span };
        glyphs.push({ text: "\n", width: 0, ink, code: null });
        continue;
      }
      const result = await fonts.split(line.replace(/\t/g, "    "), span);
      missing.push(...result.missing);
      for (const { font, text } of result.parts) {
        const stretch = span.stretch * extra;
        let ink = inks.get(font);
        if (!ink) inks.set(font, (ink = { kind: "face", font, style: span, stretch }));
        for (const letter of text) {
          glyphs.push({ text: letter, width: font.widthOfTextAtSize(letter, 1) * span.size * stretch, ink, code: null });
        }
      }
    }
  }
  return { glyphs, substituted: lost.size > 0, missing };
}

class Painter {
  readonly out: string[] = [];
  private readonly doc: PDFDocument;
  private readonly resources: Resources;
  private readonly ownFonts: Map<string, PDFRef | PDFDict>;

  constructor(doc: PDFDocument, resources: Resources, ownFonts: Map<string, PDFRef | PDFDict>) {
    this.doc = doc;
    this.resources = resources;
    this.ownFonts = ownFonts;
  }

  private paint(style: Pick<Span, "color" | "fill" | "opacity" | "outline" | "size">): string {
    const ops = [style.fill ?? `${rgbOf(style.color)} rg`];
    if (style.opacity < 1) ops.push(`/${this.transparency(style.opacity)} gs`);
    if (style.outline > 0) ops.push(`${rgbOf(style.color)} RG ${num(style.outline * style.size)} w 2 Tr`);
    return ops.join(" ");
  }

  transparency(opacity: number, blend?: string): string {
    const state = this.doc.context.obj({ Type: "ExtGState", ca: opacity, CA: opacity, ...(blend ? { BM: blend } : {}) });
    return this.resources.add("ExtGState", `${opacity} ${blend ?? ""}`, state);
  }

  private ownFont(font: PageFont): string {
    const ref = this.ownFonts.get(font.key);
    if (!ref) throw new Error(`font ${font.key} is not in the page`);
    return this.resources.add("Font", font.key, ref);
  }

  /** Letters of the page drawn again somewhere else, exactly as they were. */
  original(run: TextRun, font: PageFont, codes: Uint8Array, from: number, to: number, change: Matrix, color?: string): void {
    const glyphs = run.glyphs.slice(from, to);
    if (glyphs.length === 0) return;
    const perLetter = codes.length / run.glyphs.length;
    const along = Math.hypot(run.matrix[0], run.matrix[1]) || 1;
    const start = glyphs[0].x / along;
    const parts: string[] = [];
    glyphs.forEach((glyph, index) => {
      const at = (from + index) * perLetter;
      parts.push(hexOf([...codes.subarray(at, at + perLetter)], 1));
      const next = glyphs[index + 1];
      if (!next) return;
      const shift = ((glyph.width + glyph.x - next.x) / along) * 1000;
      if (Math.abs(shift) > 0.01) parts.push(num(shift));
    });
    const matrix = multiply(multiply(change, run.matrix), [1, 0, 0, 1, start, 0]);
    const scaled = run.size * Math.hypot(change[0], change[1]);
    const style = { ...run, size: scaled, color: color ?? run.color, fill: color ? null : run.fill };
    this.out.push(`q ${this.paint(style)} BT /${this.ownFont(font)} 1 Tf ${nums(...matrix)} Tm [${parts.join(" ")}] TJ ET Q`);
  }

  typed(part: PlacedText<Ink>, frame: { angle: number; left: number }, baseline: number): void {
    const { ink, spaceExtra } = part;
    const { style } = ink;
    const stretch = ink.kind === "face" ? ink.stretch : style.stretch;
    const em = style.size * stretch;
    const pieces: string[] = [];
    if (ink.kind === "own") {
      for (const glyph of part.glyphs as InkGlyph[]) {
        const space = glyph.text === " " ? spaceExtra : 0;
        const gap = glyph.code === null ? glyph.width + space : space;
        if (glyph.code !== null) pieces.push(hexOf([glyph.code], ink.font.bytesPerCode));
        if (gap > 0) pieces.push(num((-gap / em) * 1000));
      }
    } else {
      const text = part.glyphs.map((glyph) => glyph.text).join("");
      for (const chunk of spaceExtra > 0 ? text.split(/(?<= )/) : [text]) {
        pieces.push(ink.font.encodeText(chunk).toString());
        if (spaceExtra > 0 && chunk.endsWith(" ")) pieces.push(num((-spaceExtra / em) * 1000));
      }
    }
    const [x, y] = fromFrame(frame.angle, frame.left + part.x, baseline - style.rise);
    const cos = Math.cos(frame.angle);
    const sin = Math.sin(frame.angle);
    const slant = ink.kind === "own" ? style.slant : 0;
    const matrix = [
      em * cos,
      em * sin,
      style.size * (sin + slant * cos),
      style.size * (-cos + slant * sin),
      x,
      y,
    ];
    const font =
      ink.kind === "own" ? this.ownFont(ink.font) : this.resources.add("Font", ink.font.ref.toString(), ink.font.ref);
    const look = ink.kind === "own" ? style : { ...style, outline: 0 };
    this.out.push(`q ${this.paint(look)} BT /${font} 1 Tf ${nums(...matrix)} Tm [${pieces.join(" ")}] TJ ET Q`);
  }

  async object(object: Exclude<PageObject, { kind: "text" }>): Promise<void> {
    const { out } = this;
    switch (object.kind) {
      case "image": {
        const bytes = new Uint8Array(await object.file.arrayBuffer());
        const png = bytes[0] === 0x89 && bytes[1] === 0x50;
        const image = png ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes);
        const name = this.resources.add("XObject", `image ${object.id}`, image.ref);
        out.push(`q ${nums(object.width, 0, 0, -object.height, object.x, object.y + object.height)} cm /${name} Do Q`);
        return;
      }
      case "highlight":
        out.push(
          `q /${this.transparency(1, "Multiply")} gs ${rgbOf(object.fill ?? "#ffeb3b")} rg ` +
            `${nums(object.x, object.y, object.width, object.height)} re f Q`,
        );
        return;
      case "rectangle":
      case "ellipse": {
        const { x, y, width, height } = object;
        let path = `${nums(x, y, width, height)} re`;
        if (object.kind === "ellipse") {
          const [rx, ry] = [width / 2, height / 2];
          const [cx, cy] = [x + rx, y + ry];
          const [kx, ky] = [rx * 0.5523, ry * 0.5523];
          path =
            `${nums(cx + rx, cy)} m ${nums(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry)} c ` +
            `${nums(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy)} c ` +
            `${nums(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry)} c ` +
            `${nums(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy)} c h`;
        }
        const fill = object.fill ? `${rgbOf(object.fill)} rg` : "";
        const stroke = object.stroke ? `${rgbOf(object.stroke)} RG ${num(object.strokeWidth)} w` : "";
        if (fill || stroke) out.push(`q ${fill} ${stroke} ${path} ${fill && stroke ? "B" : fill ? "f" : "S"} Q`);
        return;
      }
      case "line":
      case "arrow": {
        const { x1, y1, x2, y2, strokeWidth } = object;
        const length = Math.hypot(x2 - x1, y2 - y1);
        if (length === 0) return;
        const pen = `${rgbOf(object.stroke)} RG ${rgbOf(object.stroke)} rg ${num(strokeWidth)} w 1 J`;
        if (object.kind === "line") {
          out.push(`q ${pen} ${nums(x1, y1)} m ${nums(x2, y2)} l S Q`);
          return;
        }
        const head = arrowHead(object);
        out.push(
          `q ${pen} ${nums(x1, y1)} m ${nums(...head.neck)} l S ` +
            `${nums(x2, y2)} m ${nums(...head.left)} l ${nums(...head.right)} l h f Q`,
        );
        return;
      }
      case "ink": {
        const [start, ...rest] = object.points;
        if (!start) return;
        const pen = `${rgbOf(object.stroke)} RG ${num(object.strokeWidth)} w 1 J 1 j`;
        // A tap leaves a dot: a line of no length with round ends.
        const lines = (rest.length > 0 ? rest : [start]).map((point) => `${nums(...point)} l`);
        out.push(`q ${pen} ${nums(...start)} m ${lines.join(" ")} S Q`);
      }
    }
  }
}

/** Shared with the editor's own drawing, so both show the same arrow. */
export function arrowHead({ x1, y1, x2, y2, strokeWidth }: { x1: number; y1: number; x2: number; y2: number; strokeWidth: number }) {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const size = Math.min(length, 6 + strokeWidth * 2.5);
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const [bx, by] = [x2 - ux * size, y2 - uy * size];
  const half = size * 0.45;
  return {
    neck: [bx, by] as [number, number],
    left: [bx - uy * half, by + ux * half] as [number, number],
    right: [bx + uy * half, by - ux * half] as [number, number],
  };
}

function moveOf(block: TextBlock, edit: BlockEdit): Matrix {
  const scale = edit.scale ?? 1;
  const [x, y] = fromFrame(block.angle, block.left, block.top);
  return [scale, 0, 0, scale, x - scale * x + edit.dx, y - scale * y + edit.dy];
}

/**
 * Marked content whose text is all being replaced. The new text takes over its tag, so a screen
 * reader still finds it at the same place in the reading order.
 */
function adoptTag(root: StreamNode, removed: Map<ShowOperator, string>, block: TextBlock, sites: ShowSite[]): number | null {
  const site = sites[block.pieces[0].run];
  if (site.node !== root) return null;
  const mark = [...site.show.marks].reverse().find((index) => root.marks[index].mcid !== null);
  if (mark === undefined) return null;
  return root.shows.filter((show) => show.marks.includes(mark)).every((show) => removed.has(show)) ? mark : null;
}

/** Writes one page's edits into the document. `page` and `blocks` must come from the same content. */
export async function applyPageEdits(
  doc: PDFDocument,
  pdfPage: PDFPage,
  page: PageRuns,
  blocks: TextBlock[],
  edits: PageEdits,
  loadFont: FontLoader,
): Promise<ApplyReport> {
  const report: ApplyReport = { boxes: {}, overflow: [], substituted: [], missing: [] };
  const root = readPageStream(doc.context, pdfPage);
  const sites = listShows(root).filter(({ show }) => show.font);
  const changed = blocks.filter((block) => edits.blocks[block.id] && changesBlock(edits.blocks[block.id]));
  if (changed.length > 0 && sites.length !== page.showCount) throw new Error("page content differs from what was read");

  const letters = new Map<number, Set<number>>();
  for (const { pieces } of changed) {
    for (const { run, from, to } of pieces) {
      const removed = letters.get(run) ?? new Set<number>();
      for (let at = from; at < to; at++) removed.add(at);
      letters.set(run, removed);
    }
  }
  const runs = new Map(page.runs.map((run) => [run.index, run]));
  const removal: Removal = { shows: new Map(), adopted: new Set(), graphics: new Map() };
  const mcids = new Set<number>();
  for (const [index, removed] of letters) {
    const { show, node } = sites[index];
    removal.shows.set(show, withoutLetters(show, runs.get(index)!, removed, node.bytes));
    for (const mark of show.marks) if (node.marks[mark].mcid !== null) mcids.add(node.marks[mark].mcid!);
  }

  const wanted = Object.entries(edits.graphics).filter(([, edit]) => changesGraphic(edit));
  if (wanted.length > 0) {
    const graphics = new Map(findGraphics(doc.context, root, page).map((graphic) => [graphic.id, graphic]));
    const changes = wanted.map(([id, edit]) => {
      const graphic = graphics.get(id);
      if (!graphic) throw new Error("page content differs from what was read");
      return { graphic, edit };
    });
    for (const { graphic, edit } of changes) {
      if (edit.removed) {
        for (const { mcid } of graphic.paints) if (mcid !== null) mcids.add(mcid);
        continue;
      }
      const { x: left, y: top, width, height } = graphicBox(graphic, edit);
      report.boxes[graphic.id] = { angle: 0, left, top, width, height };
    }
    removal.graphics = placeGraphics(doc.context, changes, page);
  }

  const resources = new Resources(doc, pdfPage.node, pdfPage.node.Resources());
  const ownFonts = new Map<string, PDFRef | PDFDict>();
  for (const font of Object.values(page.fonts)) {
    const ref = sites[font.usedBy] && fontRefOf(sites[font.usedBy]);
    if (ref) ownFonts.set(font.key, ref);
  }
  const painter = new Painter(doc, resources, ownFonts);
  const fonts = new FontBox(doc, loadFont);

  const writeText = async (
    id: string,
    spans: Span[],
    frame: { angle: number; left: number; width: number; top: number; baseline: number; leading: number; indent: number },
    align: TextBlock["align"],
  ) => {
    const { glyphs, substituted, missing } = await prepare(spans, page, fonts);
    if (substituted) report.substituted.push(id);
    report.missing.push(...missing);
    const lines = typeset<Ink>(glyphs, { ...frame, align });
    for (const line of lines) {
      for (const part of line.parts) painter.typed(part, frame, frame.top + frame.baseline + line.y);
    }
    const size = Math.max(...spans.map((span) => span.size), 1);
    const height = frame.baseline + (lines.length - 1) * frame.leading + 0.25 * size;
    report.boxes[id] = { angle: frame.angle, left: frame.left, top: frame.top, width: frame.width, height };
    return { height, inked: Math.max(0, ...lines.map((line) => line.width)) };
  };

  for (const block of changed) {
    const edit = edits.blocks[block.id];
    if (edit.removed) continue;
    const change = moveOf(block, edit);
    const [du, dv] = [
      edit.dx * Math.cos(block.angle) + edit.dy * Math.sin(block.angle),
      edit.dy * Math.cos(block.angle) - edit.dx * Math.sin(block.angle),
    ];
    if (!edit.text) {
      for (const { run: index, from, to } of block.pieces) {
        const run = runs.get(index)!;
        painter.original(run, page.fonts[run.font], sites[index].show.codes, from, to, change, edit.color);
      }
      const scale = edit.scale ?? 1;
      report.boxes[block.id] = {
        angle: block.angle,
        left: block.left + du,
        top: block.top + dv,
        width: block.width * scale,
        height: block.height * scale,
      };
      continue;
    }
    const { text } = edit;
    if (text.spans.every((span) => span.text.trim() === "")) continue;

    const mark = adoptTag(root, removal.shows, block, sites);
    if (mark !== null && !removal.adopted.has(mark)) {
      removal.adopted.add(mark);
      painter.out.push(`/${root.marks[mark].tag} <</MCID ${root.marks[mark].mcid}>> BDC`);
    }
    const before = Math.max(...block.spans.map((span) => span.size));
    const grown = Math.max(...text.spans.map((span) => span.size)) / before;
    const box = wrapBox(block, text);
    const { height, inked } = await writeText(
      block.id,
      text.spans,
      {
        angle: block.angle,
        left: box.left + du,
        width: box.width,
        top: block.top + dv,
        baseline: block.baseline * grown,
        leading: block.leading * grown,
        indent: text.align === "left" || text.align === "justify" ? block.indent : 0,
      },
      text.align,
    );
    if (mark !== null) painter.out.push("EMC");
    if (block.lineCount === 1 && text.width === undefined) {
      // The free space beside a single line is only an allowance; the box hugs the words.
      const result = report.boxes[block.id];
      if (text.align === "center") result.left += (box.width - inked) / 2;
      else if (text.align === "right") result.left += box.width - inked;
      result.width = Math.max(inked, 4);
    }
    if (dv === 0 && height > block.height + block.roomBelow + 1) report.overflow.push(block.id);
  }

  for (const object of edits.objects) {
    if (object.kind !== "text") {
      await painter.object(object);
      continue;
    }
    if (object.spans.every((span) => span.text.trim() === "")) continue;
    const size = Math.max(...object.spans.map((span) => span.size));
    const { height } = await writeText(
      object.id,
      object.spans,
      { angle: 0, left: object.x, width: object.width, top: object.y, baseline: size, leading: 1.2 * size, indent: 0 },
      object.align,
    );
    if (object.y + height > page.height) report.overflow.push(object.id);
  }

  const content = rewrite(doc, root, removal, () => resources) ?? root.bytes;
  const wrapped = joinBytes([
    toBytes(`${"q ".repeat(1 + root.missingSaves)}\n`),
    content,
    // Whatever the page left switched on must not reach the new content.
    toBytes(`\n${"Q ".repeat(1 + root.unclosedSaves)}\nq ${nums(...invert(page.view))} cm\n${painter.out.join("\n")}\nQ`),
  ]);
  pdfPage.node.set(N("Contents"), doc.context.register(doc.context.flateStream(wrapped)));
  if (changed.length > 0 || wanted.length > 0) {
    forgetTaggedText(doc, pdfPage.ref, mcids);
    // Both can hold an older picture or copy of the page.
    pdfPage.node.delete(N("Thumb"));
    pdfPage.node.delete(N("PieceInfo"));
  }
  report.missing = [...new Set(report.missing)];
  return report;
}

