import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, type PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { listShows, readPageStream, type ShowSite } from "./content-stream";
import { describeFont, type EditFamily } from "./fonts";

/** [a, b, c, d, e, f] as in PDF and canvas: x' = ax + cy + e, y' = bx + dy + f. */
export type Matrix = [number, number, number, number, number, number];

export function multiply(m: readonly number[], n: readonly number[]): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/**
 * Everything the editor works with is in view space: points, origin at the top left of the page as
 * a reader sees it, y down. Rotation and cropping are already taken care of there.
 */
export interface RunGlyph {
  text: string;
  code: number;
  /** Distance along the baseline from the start of the run, in points. */
  x: number;
  width: number;
  /** In thousandths of the font size, as a TJ array counts: the shift before it, and its own step. */
  shift: number;
  step: number;
}

export interface TextRun {
  /** Position in `listShows` of the same page. */
  index: number;
  glyphs: RunGlyph[];
  /** Shift left over after the last glyph. */
  trailing: number;
  /** One em to view space, with the start of the run at the origin. */
  matrix: Matrix;
  size: number;
  angle: number;
  /** Letter width compared with an undistorted font. */
  stretch: number;
  mirrored: boolean;
  slanted: boolean;
  font: string;
  color: string;
  /** The file's own colour instruction, which keeps CMYK black CMYK. */
  fill: string | null;
  opacity: number;
  /** Extra outline that makes letters look bold, as a share of the font size. */
  outline: number;
  /** Scans made searchable carry their text invisibly. */
  invisible: boolean;
  /** Text that cuts out a picture, or runs downwards: left alone. */
  fixed: boolean;
  mcid: number | null;
}

export interface PageFont {
  key: string;
  name: string;
  family: EditFamily;
  bold: boolean;
  italic: boolean;
  ascent: number;
  descent: number;
  /** What this page has shown the font can write: its code and width in ems. Joined letters like "fi" are one entry. */
  letters: Record<string, { code: number; width: number }>;
  /** Bytes per letter, or 0 when letters cannot be written back with this font. */
  bytesPerCode: number;
  /** A run drawn with it, to find the font in the page's resources again. */
  usedBy: number;
}

export interface PageRuns {
  width: number;
  height: number;
  /** Page coordinates to view space. */
  view: Matrix;
  runs: TextRun[];
  fonts: Record<string, PageFont>;
  showCount: number;
  /** Set when the text cannot be tied to the instructions that draw it. Nothing is guessed then. */
  locked: boolean;
}

interface PdfJsGlyph {
  unicode: string;
  width: number;
  isSpace: boolean;
  originalCharCode: number;
}

interface PdfJsFont {
  name?: string;
  vertical?: boolean;
  isType3Font?: boolean;
  fontMatrix?: number[];
  ascent?: number;
  descent?: number;
}

interface State {
  ctm: Matrix;
  text: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
  leading: number;
  font: string;
  size: number;
  charSpacing: number;
  wordSpacing: number;
  stretch: number;
  rise: number;
  mode: number;
  color: string;
  opacity: number;
  lineWidth: number;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** The font's own entry in the file, looked up from where the text is drawn. */
export function fontRefOf(site: ShowSite): PDFRef | PDFDict | undefined {
  const fonts = site.node.resources?.lookup(PDFName.of("Font"));
  if (!(fonts instanceof PDFDict) || !site.show.font) return undefined;
  const font = fonts.get(PDFName.of(site.show.font));
  return font instanceof PDFRef || font instanceof PDFDict ? font : undefined;
}

function fontFacts(doc: PDFDocument, site: ShowSite) {
  const font = doc.context.lookup(fontRefOf(site));
  if (!(font instanceof PDFDict)) return { flags: 0, weight: 0, name: "" };
  const kids = font.lookup(PDFName.of("DescendantFonts"));
  const inner = kids instanceof PDFArray ? kids.lookup(0) : font;
  const descriptor = inner instanceof PDFDict ? inner.lookup(PDFName.of("FontDescriptor")) : undefined;
  const number = (key: string) => {
    const value = descriptor instanceof PDFDict ? descriptor.lookup(PDFName.of(key)) : undefined;
    return value instanceof PDFNumber ? value.asNumber() : 0;
  };
  const name = font.lookup(PDFName.of("BaseFont"));
  return { flags: number("Flags"), weight: number("FontWeight"), name: name instanceof PDFName ? name.decodeText() : "" };
}

/**
 * Pairs two views of the same page. The file says which bytes draw each piece of text; pdf.js says
 * what those bytes spell and where they land. Both list the text in drawing order.
 */
export async function readPageRuns(doc: PDFDocument, pdf: PDFDocumentProxy, pageNumber: number): Promise<PageRuns> {
  const { OPS, AnnotationMode } = await import("pdfjs-dist");
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const view = viewport.transform.slice(0, 6) as Matrix;
  const result: PageRuns = {
    width: viewport.width,
    height: viewport.height,
    view,
    runs: [],
    fonts: {},
    showCount: 0,
    locked: false,
  };

  let sites: ShowSite[];
  try {
    sites = listShows(readPageStream(doc.context, doc.getPage(pageNumber - 1))).filter(({ show }) => show.font);
  } catch {
    return { ...result, locked: true };
  }
  result.showCount = sites.length;
  const list = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });

  const loaded = new Map<string, PdfJsFont>();
  const fontNamed = async (name: string) => {
    let font = loaded.get(name);
    if (!font) {
      font = await new Promise<PdfJsFont>((resolve) => page.commonObjs.get(name, resolve));
      loaded.set(name, font);
    }
    return font;
  };

  let state: State = {
    ctm: view,
    text: IDENTITY,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
    leading: 0,
    font: "",
    size: 0,
    charSpacing: 0,
    wordSpacing: 0,
    stretch: 1,
    rise: 0,
    mode: 0,
    color: "#000000",
    opacity: 1,
    lineWidth: 1,
  };
  const saved: State[] = [];
  const move = (x: number, y: number) => {
    state.x = state.lineX += x;
    state.y = state.lineY += y;
  };
  let index = 0;

  for (let i = 0; i < list.fnArray.length; i++) {
    const args = list.argsArray[i];
    switch (list.fnArray[i]) {
      case OPS.save:
      case OPS.paintFormXObjectBegin:
        saved.push({ ...state });
        if (list.fnArray[i] === OPS.paintFormXObjectBegin && args[0]) state.ctm = multiply(state.ctm, args[0]);
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        state = saved.pop() ?? state;
        break;
      case OPS.transform:
        state.ctm = multiply(state.ctm, args);
        break;
      case OPS.beginText:
        state.text = IDENTITY;
        state.x = state.y = state.lineX = state.lineY = 0;
        break;
      case OPS.setTextMatrix:
        state.text = Array.from(args.length === 1 ? args[0] : args) as Matrix;
        state.x = state.y = state.lineX = state.lineY = 0;
        break;
      case OPS.moveText:
        move(args[0], args[1]);
        break;
      case OPS.setLeadingMoveText:
        state.leading = -args[1];
        move(args[0], args[1]);
        break;
      case OPS.setLeading:
        state.leading = args[0];
        break;
      case OPS.nextLine:
        move(0, -state.leading);
        break;
      case OPS.setFont:
        state.font = args[0];
        state.size = args[1];
        break;
      case OPS.setCharSpacing:
        state.charSpacing = args[0];
        break;
      case OPS.setWordSpacing:
        state.wordSpacing = args[0];
        break;
      case OPS.setHScale:
        state.stretch = args[0] / 100;
        break;
      case OPS.setTextRise:
        state.rise = args[0];
        break;
      case OPS.setTextRenderingMode:
        state.mode = args[0];
        break;
      case OPS.setLineWidth:
        state.lineWidth = args[0];
        break;
      case OPS.setFillRGBColor:
        state.color = args[0];
        break;
      case OPS.setGState:
        for (const [key, value] of args[0] as [string, unknown][]) {
          if (key === "ca") state.opacity = value as number;
          else if (key === "LW") state.lineWidth = value as number;
          else if (key === "Font") [state.font, state.size] = value as [string, number];
        }
        break;
      case OPS.showText: {
        const site = sites[index];
        const glyphs = args[0] as (PdfJsGlyph | number)[];
        const count = glyphs.filter((glyph) => typeof glyph !== "number").length;
        // A letter takes one to four bytes, so counts outside that mean the two lists drifted apart.
        if (!site || site.show.codes.length < count || site.show.codes.length > count * 4) {
          return { ...result, runs: [], locked: true };
        }
        const font = await fontNamed(state.font);
        const entry = (result.fonts[state.font] ??= addFont(state.font, font, index));
        const bytes = count > 0 ? site.show.codes.length / count : 0;
        if (count > 0 && entry.bytesPerCode !== 0 && bytes !== entry.bytesPerCode) entry.bytesPerCode = 0;
        const run = readRun(state, font, glyphs, index, site);
        result.runs.push(run);
        for (const glyph of run.glyphs) {
          if (glyph.text && !(glyph.text in entry.letters)) {
            entry.letters[glyph.text] = { code: glyph.code, width: glyph.width / (run.size * run.stretch || 1) };
          }
        }
        index++;
        break;
      }
    }
  }
  page.cleanup();
  if (index !== sites.length) return { ...result, runs: [], locked: true };
  return result;

  function addFont(key: string, font: PdfJsFont, usedBy: number): PageFont {
    const facts = fontFacts(doc, sites[usedBy]);
    const count = (args: (PdfJsGlyph | number)[]) => args.filter((glyph) => typeof glyph !== "number").length;
    const first = list.argsArray.filter((_, at) => list.fnArray[at] === OPS.showText)[usedBy][0];
    const bytes = count(first) > 0 ? sites[usedBy].show.codes.length / count(first) : 1;
    return {
      key,
      ...describeFont(facts.name || font.name || "", facts.flags, facts.weight),
      ascent: font.ascent || 0.9,
      descent: Math.abs(font.descent || 0.2),
      letters: {},
      // Type 3 letters are little drawings with their own rules, so they are never typed with again.
      bytesPerCode: !font.isType3Font && Number.isInteger(bytes) && bytes <= 2 ? bytes : 0,
      usedBy,
    };
  }
}

/** Joined letters come as one character; people type them as separate ones. */
const spellOut = (text: string) => text.replace(/[\ufb00-\ufb06]/g, (joined) => joined.normalize("NFKC"));

function readRun(
  state: State,
  font: PdfJsFont,
  source: (PdfJsGlyph | number)[],
  index: number,
  { node, show }: ShowSite,
): TextRun {
  const place = multiply(state.ctm, state.text);
  const matrix = multiply(place, [state.size * state.stretch, 0, 0, state.size, state.x, state.y + state.rise]);
  const alongUnit = Math.hypot(place[0], place[1]);
  const perEm = state.size * (font.fontMatrix?.[0] ?? 0.001);
  const size = Math.hypot(matrix[2], matrix[3]);
  const reach = Math.hypot(matrix[0], matrix[1]);

  const glyphs: RunGlyph[] = [];
  let x = 0;
  let shift = 0;
  for (const glyph of source) {
    if (typeof glyph === "number") {
      shift += glyph;
      x -= (glyph * state.size) / 1000;
      continue;
    }
    const spacing = state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0);
    const width = glyph.width * perEm;
    glyphs.push({
      text: spellOut(glyph.unicode),
      code: glyph.originalCharCode,
      x: x * state.stretch * alongUnit,
      width: Math.abs(width * state.stretch * alongUnit),
      shift,
      step: state.size ? ((width + spacing) / state.size) * 1000 : 0,
    });
    x += width + spacing;
    shift = 0;
  }
  state.x += x * state.stretch;

  const mark = [...show.marks].reverse().find((at) => node.marks[at].mcid !== null);
  const upright = (matrix[0] * matrix[2] + matrix[1] * matrix[3]) / (reach * size || 1);
  return {
    index,
    glyphs,
    trailing: shift,
    matrix,
    size,
    angle: Math.atan2(matrix[1], matrix[0]),
    stretch: size ? reach / size : 1,
    mirrored: matrix[0] * matrix[3] - matrix[1] * matrix[2] > 0,
    slanted: Math.abs(upright) > 0.1,
    font: state.font,
    color: /^#[0-9a-f]{6}$/i.test(state.color) ? state.color : "#000000",
    fill: show.fill,
    opacity: state.opacity,
    outline: state.mode === 2 ? (state.lineWidth * Math.hypot(state.ctm[0], state.ctm[1])) / (size || 1) : 0,
    invisible: state.mode === 3 || state.mode === 7,
    fixed: Boolean(font.vertical) || state.size === 0 || (state.mode >= 4 && state.mode !== 7),
    mcid: mark === undefined ? null : node.marks[mark].mcid,
  };
}
