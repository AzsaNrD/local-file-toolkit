import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFStream, type PDFContext, type PDFObject } from "pdf-lib";
import { latin1, listShows, type Operator, type Replacement, type StreamNode } from "./content-stream";
import type { GraphicEdit, Rect } from "./edits";
import { multiply, type Matrix } from "./text-runs";

/**
 * The pictures and drawings a page already has. They are moved by wrapping the instructions that
 * draw them, so picture data is never read or written again and stays exactly as it was.
 */
export interface Graphic extends Rect {
  /** Position in the list, which is the same every time the same page is read. */
  id: string;
  kind: "picture" | "drawing" | "line";
  /** Fills most of the page, so a drag that starts on it is likely meant for something else. */
  backdrop: boolean;
}

/** One instruction that changes how later ones draw. */
interface Step {
  /** A later step with the same key makes this one pointless. Null for those that add up. */
  key: string | null;
  text: string;
  matrix?: Matrix;
  previous: Step | null;
}

/** Everything set since a `q`, and the level around it. */
interface Level {
  steps: Step | null;
  outer: Level | null;
}

interface Paint {
  node: StreamNode;
  order: number;
  start: number;
  end: number;
  /** Set when the same path is also a clip for what follows, which has to stay. */
  clipEnd: number | null;
  kind: Graphic["kind"];
  /** The visible part, in view space. */
  box: Rect;
  /** Where the instruction draws, and where its stream started, both to view space. */
  matrix: Matrix;
  base: Matrix;
  level: Level;
  /** Saves open around the stream's own ones. */
  extraSaves: number;
  /** A clip or mask around it would cut it off somewhere else. */
  confined: boolean;
  /** The clip of the form it is in, as an instruction. */
  frame: string | null;
  fillPattern: string | null;
  strokePattern: string | null;
  white: boolean;
  opaque: boolean;
  mcid: number | null;
  /** Name in the resources of a drawn picture or form. */
  name: string | null;
}

export interface PlacedGraphic extends Graphic {
  paints: Paint[];
}

interface State {
  matrix: Matrix;
  level: Level;
  clip: Rect | null;
  /** The clip has holes or corners, so its outline alone does not say what it lets through. */
  cutOut: boolean;
  masked: boolean;
  /** Letters used as a clip cannot be set up again elsewhere. */
  textClip: boolean;
  textMode: number;
  lineWidth: number;
  fillWhite: boolean;
  strokeWhite: boolean;
  fillPattern: string | null;
  strokePattern: string | null;
}

interface Surroundings {
  page: Rect;
  base: Matrix;
  state: Omit<State, "level">;
  frame: string | null;
  counter: { value: number };
}

const N = (name: string) => PDFName.of(name);
/** Finer than the eye needs, because a picture's own units can be the size of the page. PDF has no "1e-7". */
const exact = (value: number) => value.toFixed(8).replace(/\.?0+$/, "").replace(/^-0$/, "0");
const exacts = (values: readonly number[]) => values.map(exact).join(" ");

const TOUCHING = 3;
const MOST_ITEMS = 300;
const WHOLE_PAGE = 0.9;
const PANEL = 0.4;
const BACKDROP = 0.6;
const SAME_PLACE = 0.7;

const REPLACED = new Set(["w", "J", "j", "M", "d", "ri", "i", "Tc", "Tw", "Tz", "TL", "Tf", "Tr", "Ts"]);
const COLORS: Record<string, "fill" | "stroke"> = {
  g: "fill", rg: "fill", k: "fill", cs: "fill", sc: "fill", scn: "fill",
  G: "stroke", RG: "stroke", K: "stroke", CS: "stroke", SC: "stroke", SCN: "stroke",
};
const PATH = new Set(["m", "l", "c", "v", "y", "re", "h"]);
const PAINT = new Set(["S", "s", "f", "F", "f*", "B", "B*", "b", "b*", "n"]);
const SHOWS = new Set(["Tj", "TJ", "'", '"']);

const right = (box: Rect) => box.x + box.width;
const bottom = (box: Rect) => box.y + box.height;
const area = (box: Rect) => box.width * box.height;

function boundsOf(points: [number, number][]): Rect {
  let [left, top, farRight, farBottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    farRight = Math.max(farRight, x);
    farBottom = Math.max(farBottom, y);
  }
  return { x: left, y: top, width: farRight - left, height: farBottom - top };
}

const place = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function boxThrough(m: Matrix, [x1, y1, x2, y2]: number[]): Rect {
  return boundsOf([place(m, x1, y1), place(m, x2, y1), place(m, x1, y2), place(m, x2, y2)]);
}

function overlap(a: Rect, b: Rect | null): Rect | null {
  if (!b) return a;
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [width, height] = [Math.min(right(a), right(b)) - x, Math.min(bottom(a), bottom(b)) - y];
  return width < 0 || height < 0 ? null : { x, y, width, height };
}

const joined = (a: Rect, b: Rect): Rect => boundsOf([[a.x, a.y], [right(a), bottom(a)], [b.x, b.y], [right(b), bottom(b)]]);

const contains = (outer: Rect | null, inner: Rect, slack = 1) =>
  !outer ||
  (outer.x <= inner.x + slack &&
    outer.y <= inner.y + slack &&
    right(outer) >= right(inner) - slack &&
    bottom(outer) >= bottom(inner) - slack);

const touches = (a: Rect, b: Rect, gap: number) =>
  a.x <= right(b) + gap && b.x <= right(a) + gap && a.y <= bottom(b) + gap && b.y <= bottom(a) + gap;

export function invert(m: Matrix): Matrix {
  const determinant = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / determinant,
    -m[1] / determinant,
    -m[2] / determinant,
    m[0] / determinant,
    (m[2] * m[5] - m[3] * m[4]) / determinant,
    (m[1] * m[4] - m[0] * m[5]) / determinant,
  ];
}

const usable = (m: Matrix) => m.every(Number.isFinite) && Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12;

/** Four corners, the first one perhaps twice. */
function isBox(points: [number, number][], box: Rect): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  return (
    points.length <= 5 &&
    points.every(([x, y]) => (near(x, box.x) || near(x, right(box))) && (near(y, box.y) || near(y, bottom(box))))
  );
}

function numbersOf(value: PDFObject | undefined): number[] {
  return value instanceof PDFArray
    ? value.asArray().map((item) => (item instanceof PDFNumber ? item.asNumber() : 0))
    : [];
}

/** White on white paper cannot be seen, whichever way the file spells it. */
function isWhite(values: string[]): boolean {
  const amounts = values.map(Number);
  return amounts.length === 4 ? amounts.every((value) => value === 0) : amounts.length > 0 && amounts.every((value) => value === 1);
}

function readPaints(context: PDFContext, node: StreamNode, around: Surroundings): Paint[] {
  const { bytes, resources } = node;
  const { page, base, frame, counter } = around;
  const paints: Paint[] = [];
  const forms = new Map(node.forms.map((form) => [form.start, form]));
  const seed: Step | null = frame ? { key: null, text: frame, previous: null } : null;
  let state: State = { ...around.state, level: { steps: seed, outer: null } };
  const saved: State[] = [];
  const marks: (number | null)[] = [];
  let missing = 0;
  let inText = false;
  let lettersClip = false;
  let inlineStart: number | null = null;
  let path: { start: number; points: [number, number][]; clips: boolean; broken: boolean } | null = null;

  const textOf = ([start, end]: [number, number]) => latin1(bytes.subarray(start, end));
  const entry = (category: string, name: string) => {
    const list = resources?.lookup(N(category));
    return list instanceof PDFDict ? list.lookup(N(name)) : undefined;
  };
  const remember = (key: string | null, text: string, matrix?: Matrix) => {
    state.level = { ...state.level, steps: { key, text, matrix, previous: state.level.steps } };
  };
  const isConfined = () => state.masked || state.cutOut || !contains(state.clip, page);
  const paint = (
    kind: Graphic["kind"],
    start: number,
    end: number,
    whole: Rect,
    extra: Partial<Pick<Paint, "clipEnd" | "white" | "opaque" | "name">> = {},
  ) => {
    const visible = overlap(whole, state.clip);
    const box = visible && overlap(visible, page);
    if (!box || inText || state.textClip || !usable(state.matrix)) return;
    paints.push({
      node,
      order: counter.value++,
      start,
      end,
      clipEnd: null,
      kind,
      box,
      matrix: state.matrix,
      base,
      level: state.level,
      extraSaves: node.missingSaves - missing,
      confined: isConfined(),
      frame,
      fillPattern: state.fillPattern,
      strokePattern: state.strokePattern,
      white: false,
      opaque: false,
      mcid: marks.findLast((mark) => mark !== null) ?? null,
      name: null,
      ...extra,
    });
  };

  for (const operator of node.operators) {
    const { op, args, start, end } = operator;

    if (PATH.has(op)) {
      path ??= { start, points: [], clips: false, broken: false };
      const values = args.map((range) => Number(textOf(range)));
      if (values.some(Number.isNaN)) continue;
      const add = (x: number, y: number) => path!.points.push(place(state.matrix, x, y));
      if (op === "re") {
        const [x, y, width, height] = values;
        add(x, y);
        add(x + width, y);
        add(x, y + height);
        add(x + width, y + height);
      } else {
        for (let i = 0; i + 1 < values.length; i += 2) add(values[i], values[i + 1]);
      }
      continue;
    }
    if (op === "W" || op === "W*") {
      if (path) path.clips = true;
      continue;
    }
    if (PAINT.has(op)) {
      const done = path;
      path = null;
      if (!done) continue;
      const outline = done.points.length > 0 ? boundsOf(done.points) : null;
      if (outline && op !== "n" && !done.broken) {
        const strokes = /^[sSbB]/.test(op);
        const fills = /^[fFbB]/.test(op);
        const pad = strokes ? (state.lineWidth * Math.sqrt(Math.abs(state.matrix[0] * state.matrix[3] - state.matrix[1] * state.matrix[2]))) / 2 : 0;
        paint(
          "drawing",
          done.start,
          end,
          { x: outline.x - pad, y: outline.y - pad, width: outline.width + 2 * pad, height: outline.height + 2 * pad },
          { clipEnd: done.clips ? start : null, white: (!fills || state.fillWhite) && (!strokes || state.strokeWhite) },
        );
      }
      if (done.clips) {
        if (!outline || !isBox(done.points, outline)) state.cutOut = true;
        state.clip = overlap(outline ?? { x: 0, y: 0, width: 0, height: 0 }, state.clip) ?? { x: 0, y: 0, width: 0, height: 0 };
        remember(null, `${latin1(bytes.subarray(done.start, start))} n`);
      }
      continue;
    }
    // Anything else inside a path is against the rules, and taking the path out would take it along.
    if (path) path.broken = true;

    if (op === "q") {
      saved.push({ ...state });
      state.level = { steps: null, outer: state.level };
    } else if (op === "Q") {
      const previous = saved.pop();
      if (previous) state = previous;
      else missing++;
    } else if (op === "cm") {
      const matrix = args.map((range) => Number(textOf(range))) as Matrix;
      if (matrix.length !== 6 || matrix.some(Number.isNaN)) continue;
      state.matrix = multiply(state.matrix, matrix);
      remember(null, latin1(bytes.subarray(start, end)), matrix);
    } else if (op === "gs") {
      const name = args[0] ? textOf(args[0]) : "";
      const settings = entry("ExtGState", name.slice(1));
      if (settings instanceof PDFDict) {
        const mask = settings.lookup(N("SMask"));
        if (mask) state.masked = mask !== N("None");
        const width = settings.lookup(N("LW"));
        if (width instanceof PDFNumber) state.lineWidth = width.asNumber();
      }
      remember(`gs ${name}`, latin1(bytes.subarray(start, end)));
    } else if (op in COLORS) {
      const side = COLORS[op];
      const values = args.map(textOf);
      const last = values.at(-1) ?? "";
      const pattern = (op === "scn" || op === "SCN") && last.startsWith("/") ? latin1(bytes.subarray(start, end)) : null;
      const white = op.toLowerCase() !== "cs" && !pattern && isWhite(values);
      if (side === "fill") Object.assign(state, { fillPattern: pattern, fillWhite: white });
      else Object.assign(state, { strokePattern: pattern, strokeWhite: white });
      remember(/^scn?$/i.test(op) ? `${side} value` : side, latin1(bytes.subarray(start, end)));
    } else if (REPLACED.has(op)) {
      if (op === "w" && args[0]) state.lineWidth = Number(textOf(args[0])) || 0;
      if (op === "Tr" && args[0]) state.textMode = Number(textOf(args[0])) || 0;
      remember(op, latin1(bytes.subarray(start, end)));
    } else if (op === "BT") {
      inText = true;
      lettersClip = false;
    } else if (op === "ET") {
      inText = false;
      if (lettersClip) state.textClip = true;
    } else if (SHOWS.has(op)) {
      if (state.textMode >= 4) lettersClip = true;
      if (op === '"' && args.length === 3) {
        remember("Tw", `${textOf(args[0])} Tw`);
        remember("Tc", `${textOf(args[1])} Tc`);
      }
    } else if (op === "BMC") {
      marks.push(null);
    } else if (op === "BDC") {
      marks.push(node.marks.find((mark) => mark.start === start)?.mcid ?? null);
    } else if (op === "EMC") {
      marks.pop();
    } else if (op === "BI") {
      inlineStart = start;
    } else if (op === "ID") {
      if (inlineStart !== null) paint("picture", inlineStart, end, boxThrough(state.matrix, [0, 0, 1, 1]));
      inlineStart = null;
    } else if (op === "sh") {
      paint("drawing", start, end, page);
    } else if (op === "Do" && args[0]) {
      const name = textOf(args[0]).slice(1);
      const target = entry("XObject", name);
      if (!(target instanceof PDFStream)) continue;
      const { dict } = target;
      const child = forms.get(start)?.child;
      if (!child) {
        if (dict.lookup(N("Subtype")) !== N("Image")) continue;
        const opaque = !dict.has(N("SMask")) && !dict.has(N("Mask")) && !dict.has(N("ImageMask")) && !state.masked;
        paint("picture", start, end, boxThrough(state.matrix, [0, 0, 1, 1]), { opaque, name });
        continue;
      }
      const own = numbersOf(dict.lookup(N("Matrix")));
      const inside = own.length === 6 ? multiply(state.matrix, own) : state.matrix;
      const bbox = numbersOf(dict.lookup(N("BBox")));
      if (!usable(inside) || bbox.length !== 4) continue;
      const edge = boxThrough(inside, bbox);
      const [x, y] = [Math.min(bbox[0], bbox[2]), Math.min(bbox[1], bbox[3])];
      const { level, ...inherited } = state;
      void level;
      const inner = readPaints(context, child, {
        page,
        base: inside,
        counter,
        frame: contains(edge, page)
          ? null
          : `${exacts([x, y, Math.abs(bbox[2] - bbox[0]), Math.abs(bbox[3] - bbox[1])])} re W n`,
        state: { ...inherited, matrix: inside, clip: overlap(edge, state.clip) ?? { x: 0, y: 0, width: 0, height: 0 } },
      });
      if (inner.length === 0) continue;
      const whole = inner.map((item) => item.box).reduce(joined);
      const hasText = listShows(child).length > 0;
      if (!hasText && area(whole) <= PANEL * area(page)) {
        paint(inner.some((item) => item.kind === "picture") ? "picture" : "drawing", start, end, whole, {
          white: inner.every((item) => item.white),
          name,
        });
      } else if (!isConfined() && !state.textClip) {
        // Nothing drawn in a form can leave the clip its page puts around it, so then it stays put.
        paints.push(...inner);
      }
    }
  }
  return paints;
}

interface Group {
  box: Rect;
  paints: Paint[];
}

/** Joins whatever `belongs` together, until nothing does any more. */
function gather(paints: Paint[], belongs: (a: Rect, b: Rect) => boolean): Group[] {
  const groups: Group[] = [];
  for (const item of paints) {
    // Drawings come in long rows of strokes at the same place, so the latest group is the best guess.
    const latest = groups.at(-1);
    if (latest && contains(latest.box, item.box, 0) && belongs(latest.box, item.box)) {
      latest.paints.push(item);
      continue;
    }
    let group: Group = { box: item.box, paints: [item] };
    for (let at = groups.length - 1; at >= 0; at--) {
      if (!belongs(groups[at].box, group.box)) continue;
      const [other] = groups.splice(at, 1);
      group = { box: joined(other.box, group.box), paints: other.paints.concat(group.paints) };
      at = groups.length;
    }
    groups.push(group);
  }
  return groups;
}

/** Some programs cut one picture into strips. Those share their sides and lie edge to edge. */
function sameStrip(a: Rect, b: Rect): boolean {
  const near = (one: number, other: number) => Math.abs(one - other) < 0.75;
  const sameColumn = near(a.x, b.x) && near(right(a), right(b));
  const sameRow = near(a.y, b.y) && near(bottom(a), bottom(b));
  return (
    (sameColumn && (sameRow || near(bottom(a), b.y) || near(bottom(b), a.y))) ||
    (sameRow && (near(right(a), b.x) || near(right(b), a.x)))
  );
}

/** Finds the pictures and drawings of a page. The same page always gives the same list. */
export function findGraphics(
  context: PDFContext,
  root: StreamNode,
  { view, width, height }: { view: Matrix; width: number; height: number },
): PlacedGraphic[] {
  const page: Rect = { x: 0, y: 0, width, height };
  const paints = readPaints(context, root, {
    page,
    base: view,
    frame: null,
    counter: { value: 0 },
    state: {
      matrix: view,
      clip: null,
      cutOut: false,
      masked: false,
      textClip: false,
      textMode: 0,
      lineWidth: 1,
      fillWhite: false,
      strokeWhite: false,
      fillPattern: null,
      strokePattern: null,
    },
  });

  const pictures = gather(paints.filter((item) => item.kind === "picture"), sameStrip);
  const shapes = paints.filter((item) => item.kind === "drawing" && area(item.box) < WHOLE_PAGE * area(page));
  const panels = shapes.filter((item) => !item.white && area(item.box) > PANEL * area(page));
  const small = shapes.filter((item) => !item.white && area(item.box) <= PANEL * area(page));
  let gap = TOUCHING;
  let drawings = gather(small, (a, b) => touches(a, b, gap));
  while (drawings.length > MOST_ITEMS && gap < Math.max(width, height)) {
    gap *= 3;
    drawings = gather(small, (a, b) => touches(a, b, gap));
  }
  drawings.push(...panels.map((item) => ({ box: item.box, paints: [item] })));

  // White shapes are only noticed as part of something else, a table for instance.
  for (const item of shapes) {
    if (!item.white) continue;
    drawings
      .filter((group) => contains(group.box, item.box))
      .sort((a, b) => area(a.box) - area(b.box))[0]
      ?.paints.push(item);
  }
  const covers = pictures
    .filter((group) => group.paints.every((item) => item.opaque))
    .map((group) => ({ box: group.box, order: Math.min(...group.paints.map((item) => item.order)) }));
  const seen = drawings.filter(
    (group) =>
      !group.paints.every((item) => covers.some((cover) => cover.order > item.order && contains(cover.box, item.box, 0.5))),
  );

  // A frame around a picture, or a shadow behind a shape: people see one thing.
  const alone = seen.filter((group) => {
    const partner = pictures.find((other) => {
      const shared = overlap(group.box, other.box);
      return shared && area(shared) >= SAME_PLACE * (area(group.box) + area(other.box) - area(shared));
    });
    if (!partner) return true;
    partner.box = joined(partner.box, group.box);
    partner.paints.push(...group.paints);
    return false;
  });

  return [...pictures, ...alone]
    .map((group) => ({ ...group, paints: group.paints.sort((a, b) => a.order - b.order) }))
    .sort((a, b) => a.paints[0].order - b.paints[0].order)
    .map(({ box, paints: parts }, index) => ({
      id: `graphic-${index}`,
      kind:
        parts.at(-1)!.kind === "picture" || parts.some((item) => item.opaque)
          ? "picture"
          : parts.length === 1 && Math.min(box.width, box.height) < 4 ? "line" : "drawing",
      ...box,
      backdrop: area(box) >= BACKDROP * area(page),
      paints: parts,
    }));
}

/** The settings of these levels again, without the ones that were overruled. */
function replay(levels: Level[]): string {
  const steps: Step[] = [];
  const overruled = new Set<string>();
  for (const level of [...levels].reverse()) {
    for (let step = level.steps; step; step = step.previous) {
      if (step.key !== null) {
        if (overruled.has(step.key)) continue;
        overruled.add(step.key);
        // Choosing a colour space or a plain colour starts over.
        if (step.key === "fill" || step.key === "stroke") overruled.add(`${step.key} value`);
      }
      steps.push(step);
    }
  }
  const out: string[] = [];
  let pending: Step[] = [];
  const flush = () => {
    if (pending.length === 1) out.push(pending[0].text);
    else if (pending.length > 1) out.push(`${exacts(pending.map((step) => step.matrix!).reduce(multiply))} cm`);
    pending = [];
  };
  for (const step of steps.reverse()) {
    if (step.matrix) {
      pending.push(step);
      continue;
    }
    // Clips and masks take their place from the matrix in force right then.
    if (step.key === null || step.key.startsWith("gs ")) flush();
    out.push(step.text);
  }
  flush();
  return out.join("\n");
}

function levelsOf(level: Level): Level[] {
  const levels: Level[] = [];
  for (let at: Level | null = level; at; at = at.outer) levels.unshift(at);
  return levels;
}

export interface NodeChange {
  replacements: Replacement[];
  /** Set for a form whose own clip has to become an instruction, so what moves can leave it. */
  frame: { clip: string; bbox: number[] } | null;
  moved: boolean;
  /** Names of pictures and forms that this stream may not need any more. */
  dropped: { name: string; start: number }[];
  /** Copies of patterns the changed instructions use, by their new name. */
  patterns: Map<string, PDFDict | PDFRawStream>;
}

export function changeOf(box: Rect, { dx, dy, scale = 1 }: GraphicEdit): Matrix {
  return [scale, 0, 0, scale, box.x - scale * box.x + dx, box.y - scale * box.y + dy];
}

/** A pattern sits still on the page while shapes move over it, so a moved shape needs a moved copy. */
function movedPattern(context: PDFContext, node: StreamNode, name: string, change: Matrix): PDFDict | PDFRawStream | null {
  const list = node.resources?.lookup(N("Pattern"));
  const pattern = list instanceof PDFDict ? list.lookup(N(name)) : undefined;
  const source = pattern instanceof PDFRawStream ? pattern.dict : pattern;
  if (!(source instanceof PDFDict)) return null;
  const dict = source.clone(context);
  const own = numbersOf(dict.lookup(N("Matrix")));
  dict.set(N("Matrix"), context.obj(own.length === 6 ? multiply(change, own) : change));
  return pattern instanceof PDFRawStream ? PDFRawStream.of(dict, pattern.contents) : dict;
}

/** What has to change in each stream for the graphics to end up where the edits put them. */
export function placeGraphics(
  context: PDFContext,
  changed: { graphic: PlacedGraphic; edit: GraphicEdit }[],
  size: { width: number; height: number },
): Map<StreamNode, NodeChange> {
  const changes = new Map<StreamNode, NodeChange>();
  const known = new Map<string, string>();
  for (const { graphic, edit } of changed) {
    const change = changeOf(graphic, edit);
    for (const paint of graphic.paints) {
      const { node, start, end, clipEnd } = paint;
      let entry = changes.get(node);
      if (!entry) changes.set(node, (entry = { replacements: [], frame: null, moved: false, dropped: [], patterns: new Map() }));
      const { patterns } = entry;
      // A clip shared with what follows is put back once the drawing itself is done.
      const kept = clipEnd === null ? "" : ` ${latin1(node.bytes.subarray(start, clipEnd))} n`;
      if (edit.removed) {
        entry.replacements.push({ start, end, text: kept || " " });
        if (paint.name) entry.dropped.push({ name: paint.name, start });
        continue;
      }

      entry.moved = true;
      const wholeStream = multiply(invert(paint.base), multiply(change, paint.base));
      const colors = [paint.fillPattern, paint.strokePattern]
        .map((instruction) => {
          if (!instruction) return "";
          const [, before, name, op] = /^([\s\S]*)\/(\S+)\s+(scn|SCN)$/.exec(instruction) ?? [];
          if (!name) return "";
          const key = `${name} ${graphic.id}`;
          let alias = known.get(key);
          if (!alias || !patterns.has(alias)) {
            const copy = movedPattern(context, node, name, wholeStream);
            if (!copy) return "";
            alias = `Moved-${known.size}-${graphic.id}`;
            known.set(key, alias);
            patterns.set(alias, copy);
          }
          return `${before}/${alias} ${op}\n`;
        })
        .join("");
      const drawing = `${colors}${latin1(node.bytes.subarray(start, end))}`;
      if (!paint.confined) {
        const here = multiply(invert(paint.matrix), multiply(change, paint.matrix));
        entry.replacements.push({ start, end, text: `q ${exacts(here)} cm\n${drawing}\nQ${kept}` });
        continue;
      }

      // The clip or mask around it goes along: out of every level, draw, and back in.
      const levels = levelsOf(paint.level);
      const out = "Q ".repeat(paint.extraSaves + levels.length);
      const back = `${"q ".repeat(paint.extraSaves)}${levels.map((level) => `q\n${replay([level])}`).join("\n")}`;
      entry.replacements.push({
        start,
        end,
        text: `${out}\nq ${exacts(wholeStream)} cm\n${replay(levels)}\n${drawing}\nQ\n${back}\n${kept}`,
      });
      if (paint.frame) {
        const edge = boxThrough(invert(paint.base), [0, 0, size.width, size.height]);
        entry.frame = { clip: paint.frame, bbox: [edge.x, edge.y, right(edge), bottom(edge)] };
      }
    }
  }
  return changes;
}

/** True when the stream still draws this picture or form somewhere else. */
export function stillDraws(node: StreamNode, name: string, gone: Set<number>): boolean {
  const draws = (operator: Operator) =>
    operator.op === "Do" &&
    !gone.has(operator.start) &&
    operator.args[0] &&
    latin1(node.bytes.subarray(operator.args[0][0] + 1, operator.args[0][1])) === name;
  // A form without a list of its own looks names up in this one.
  return node.operators.some(draws) || node.forms.some(({ child }) => child && child.resources === node.resources);
}
