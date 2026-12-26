import type { EditFamily } from "./fonts";
import type { PageRuns, TextRun } from "./text-runs";

export type TextAlign = "left" | "center" | "right" | "justify";

export interface TextStyle {
  /** Key of the PDF's own font, or null to write with one of the bundled families. */
  source: string | null;
  family: EditFamily;
  bold: boolean;
  italic: boolean;
  size: number;
  color: string;
  /** The file's own colour instruction, valid while `color` is unchanged. */
  fill: string | null;
  opacity: number;
  stretch: number;
  /** Sideways lean of an upright font, as a share of the height. */
  slant: number;
  outline: number;
  /** Height above the baseline, for superscripts. */
  rise: number;
}

export interface Span extends TextStyle {
  text: string;
}

/** Letters `from` up to `to` of one run. */
export interface Piece {
  run: number;
  from: number;
  to: number;
}

/**
 * A line or paragraph. Positions are in the block's own frame: view space turned by `angle`, so
 * `left` runs along the text and `top` across it.
 */
export interface TextBlock {
  id: string;
  angle: number;
  left: number;
  top: number;
  width: number;
  height: number;
  /** From `top` to the first line's baseline, and from one baseline to the next. */
  baseline: number;
  leading: number;
  align: TextAlign;
  /** Extra start of the first line; negative when the other lines are the indented ones. */
  indent: number;
  lineCount: number;
  /** Free space around the block before other text or the margin. */
  roomLeft: number;
  roomRight: number;
  roomBelow: number;
  pieces: Piece[];
  /** Wrapped lines are joined with spaces; a line break is one the writer made. */
  spans: Span[];
  /** False when the letters cannot be read or typed again. Moving and deleting still work. */
  retypable: boolean;
}

interface Letter {
  text: string;
  style: TextStyle;
}

interface Fragment {
  pieces: Piece[];
  letters: Letter[];
  start: number;
  /** End of the last visible letter. */
  end: number;
  /** The same two, counting spaces. */
  fullStart: number;
  fullEnd: number;
  baseline: number;
  size: number;
  ascent: number;
  descent: number;
  mcids: Set<number>;
  angle: number;
  readable: boolean;
}

interface Line extends Fragment {
  firstWord: number;
}

/** Gaps in ems: narrower than a space, a space, and a jump to another cell or column. */
const SPACE_GAP = 0.15;
const COLUMN_GAP = 1.2;
const TAGGED_COLUMN_GAP = 0.3;

const isBlank = (text: string) => text.trim() === "";
// Control and private-use codes mean the file does not say which letters these are. Arabic, Hebrew
// and Asian scripts need shaping the bundled fonts cannot do.
const UNREADABLE = /[\u0000-\u0008\u000e-\u001f\ufffd\ue000-\uf8ff\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u2e80-\u9fff\uac00-\ud7ff]/;

export const toFrame = (angle: number, x: number, y: number): [number, number] => [
  x * Math.cos(angle) + y * Math.sin(angle),
  y * Math.cos(angle) - x * Math.sin(angle),
];
export const fromFrame = (angle: number, u: number, v: number): [number, number] => [
  u * Math.cos(angle) - v * Math.sin(angle),
  u * Math.sin(angle) + v * Math.cos(angle),
];

function styleOf(run: TextRun, page: PageRuns): TextStyle {
  const font = page.fonts[run.font];
  const [a, b, c, d] = run.matrix;
  return {
    source: font.bytesPerCode > 0 ? run.font : null,
    family: font.family,
    bold: font.bold || run.outline > 0,
    italic: font.italic || run.slanted,
    size: run.size,
    color: run.color,
    fill: run.fill,
    opacity: run.opacity,
    stretch: run.stretch,
    slant: run.slanted ? (a * c + b * d) / (Math.hypot(a, b) * run.size || 1) : 0,
    outline: run.outline,
    rise: 0,
  };
}

/** Cuts a run where it jumps to another column: some files draw a whole table row in one go. */
function fragmentsOf(run: TextRun, page: PageRuns, angle: number): Fragment[] {
  const font = page.fonts[run.font];
  const [startU, baseline] = toFrame(angle, run.matrix[4], run.matrix[5]);
  const style = styleOf(run, page);
  const fragments: Fragment[] = [];
  let current: Fragment | null = null;

  run.glyphs.forEach((glyph, at) => {
    const from = startU + glyph.x;
    const gap: number = current ? from - current.fullEnd : 0;
    if (!current || (font.bytesPerCode > 0 && gap > COLUMN_GAP * run.size)) {
      current = {
        pieces: [{ run: run.index, from: at, to: at }],
        letters: [],
        start: Infinity,
        end: -Infinity,
        fullStart: from,
        fullEnd: from,
        baseline,
        size: run.size,
        ascent: Math.max(0.75, font.ascent) * run.size,
        descent: Math.max(0.2, font.descent) * run.size,
        mcids: new Set(run.mcid === null ? [] : [run.mcid]),
        angle,
        readable: !run.mirrored,
      };
      fragments.push(current);
    } else if (gap > SPACE_GAP * run.size && !isBlank(glyph.text) && !isBlank(current.letters.at(-1)?.text ?? " ")) {
      current.letters.push({ text: " ", style });
    }
    current.pieces[0].to = at + 1;
    // No-break spaces would stop a retyped paragraph from wrapping.
    current.letters.push({ text: glyph.text.replace(/\u00a0/g, " "), style });
    if (!glyph.text || UNREADABLE.test(glyph.text)) current.readable = false;
    if (!isBlank(glyph.text)) {
      current.start = Math.min(current.start, from);
      current.end = Math.max(current.end, from + glyph.width);
    }
    current.fullEnd = from + glyph.width;
  });
  return fragments.map((fragment) =>
    fragment.start === Infinity ? { ...fragment, start: fragment.fullEnd, end: fragment.fullEnd } : fragment,
  );
}

const textOf = (letters: Letter[]) => letters.map((letter) => letter.text).join("");

/** Adds what comes next on the same line. */
function extend(line: Fragment, next: Fragment): void {
  const gap = next.start - line.end;
  const last = line.letters.at(-1);
  const startsBlank = isBlank(next.letters[0]?.text ?? " ");
  if (gap > SPACE_GAP * Math.min(line.size, next.size) && last && !isBlank(last.text) && !startsBlank) {
    line.letters.push({ text: " ", style: last.style });
  }
  const rise = line.baseline - next.baseline;
  for (const letter of next.letters) {
    // A space often comes from another font than the words around it. Following the word before it
    // keeps one style from turning into three.
    const style = isBlank(letter.text) && line.letters.length > 0 ? line.letters.at(-1)!.style : letter.style;
    line.letters.push({ text: letter.text, style: Math.abs(rise) > 0.3 && style === letter.style ? { ...style, rise } : style });
  }
  line.pieces.push(...next.pieces);
  if (!isBlank(textOf(next.letters))) line.end = Math.max(line.end, next.end);
  line.fullEnd = Math.max(line.fullEnd, next.fullEnd);
  line.ascent = Math.max(line.ascent, next.ascent + rise);
  line.descent = Math.max(line.descent, next.descent - rise);
  line.readable &&= next.readable;
  for (const mcid of next.mcids) line.mcids.add(mcid);
}

function buildLines(fragments: Fragment[]): Line[] {
  const rows: Fragment[][] = [];
  for (const fragment of [...fragments].sort((a, b) => b.size - a.size || a.baseline - b.baseline)) {
    const row = rows.find(([main]) => {
      const offset = Math.abs(fragment.baseline - main.baseline);
      // Small raised or lowered letters belong to the line, a smaller line of its own does not.
      return offset <= (fragment.size < 0.8 * main.size ? 0.45 : 0.2) * main.size;
    });
    if (row) row.push(fragment);
    else rows.push([fragment]);
  }

  const lines: Fragment[] = [];
  for (const row of rows) {
    const open: Fragment[] = [];
    for (const fragment of row.sort((a, b) => a.start - b.start || a.fullEnd - b.fullEnd)) {
      const blank = isBlank(textOf(fragment.letters));
      const twin = open.find(
        (line) =>
          !blank &&
          fragment.start < line.end - 0.5 * fragment.size &&
          Math.abs(fragment.start - line.start) < 0.1 * fragment.size &&
          textOf(line.letters).trim() === textOf(fragment.letters).trim(),
      );
      if (twin) {
        // The same word drawn twice, a hair apart, to look bold or to throw a shadow.
        twin.pieces.push(...fragment.pieces);
        continue;
      }
      const line = open.find((candidate) => {
        const gap = fragment.fullStart - candidate.fullEnd;
        const size = Math.max(fragment.size, candidate.size);
        // Table cells are tagged one by one, but so are bold words. Those have a space beside them.
        const spaced = isBlank(candidate.letters.at(-1)!.text) || isBlank(fragment.letters[0].text);
        const tagged =
          !spaced && candidate.mcids.size > 0 && fragment.mcids.size > 0 && ![...fragment.mcids].some((id) => candidate.mcids.has(id));
        return gap > -0.5 * size && gap < (tagged ? TAGGED_COLUMN_GAP : COLUMN_GAP) * size;
      });
      if (line) {
        extend(line, fragment);
      } else {
        open.push({
          ...fragment,
          pieces: [...fragment.pieces],
          letters: [...fragment.letters],
          mcids: new Set(fragment.mcids),
        });
      }
    }
    lines.push(...open);
  }

  return lines
    .filter((line) => !isBlank(textOf(line.letters)))
    .map((line) => {
      const text = textOf(line.letters);
      const word = /^\s*\S+/.exec(text)![0].length;
      // Close enough to tell whether the word would have fitted on the line above.
      return { ...line, firstWord: ((line.end - line.start) * word) / text.trimEnd().length };
    });
}

type Join = "wrapped" | "break" | null;

const near = (a: number, b: number, within: number) => Math.abs(a - b) <= within;
const sources = (line: Line) => new Set(line.letters.map(({ style }) => `${style.source}${style.family}${style.bold}`));

function howToJoin(block: Line[], next: Line, columnRight: number): Join {
  const last = block[block.length - 1];
  const size = last.size;
  const leading = next.baseline - last.baseline;
  if (!near(next.size, size, 0.08 * size) || leading < 0.8 * size || leading > 1.75 * size) return null;
  if (block.length > 1 && !near(leading, last.baseline - block[block.length - 2].baseline, 0.15 * size)) return null;
  if (next.start > last.end || next.end < last.start) return null;

  const sameTag = [...next.mcids].some((id) => last.mcids.has(id));
  const lastSources = sources(last);
  if (!sameTag && ![...sources(next)].some((source) => lastSources.has(source))) return null;

  const rest = block.slice(1);
  const leftEdge = rest.length > 0 ? rest[0].start : last.start;
  const flush = near(next.start, leftEdge, 1.5);
  const indented = block.length === 1 && Math.abs(next.start - last.start) <= 4 * size;
  if (flush || indented) {
    const fits = last.end + 0.25 * size + next.firstWord <= columnRight + 0.5;
    if (!fits && last.end - last.start > 6 * size) return "wrapped";
    if (sameTag) return fits ? "break" : "wrapped";
  }
  const centered = near(next.start + next.end, last.start + last.end, 3);
  const rightEdge = near(next.end, last.end, 1);
  if (!flush && (centered || rightEdge) && leading <= 1.45 * size) return "break";
  return null;
}

function alignmentOf(lines: Line[], joins: Join[], columnRight: number, peersAtRight: number): TextAlign {
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const lefts = (lines.length > 2 ? lines.slice(1) : lines).map((line) => line.start);
  if (spread(lefts) > 1.5 && joins.includes("break")) {
    if (spread(lines.map((line) => line.end)) <= 1) return "right";
    if (spread(lines.map((line) => line.start + line.end)) <= 3) return "center";
  }
  const full = lines.filter((_, index) => joins[index] === "wrapped").map((line) => line.end);
  if (full.length > 0 && full.every((end) => near(end, columnRight, Math.max(0.75, 0.12 * lines[0].size))) && (full.length > 1 || peersAtRight > 1)) {
    return "justify";
  }
  return "left";
}

function mergeLetters(letters: Letter[]): Span[] {
  const spans: Span[] = [];
  let previous: string | null = null;
  for (const { text, style } of letters) {
    const key = JSON.stringify(style);
    if (key === previous) spans[spans.length - 1].text += text;
    else spans.push({ ...style, text });
    previous = key;
  }
  return spans;
}

/** Groups the text of a page into the lines and paragraphs a person would point at. */
export function findBlocks(page: PageRuns): TextBlock[] {
  const byAngle = new Map<number, Fragment[]>();
  for (const run of page.runs) {
    if (run.invisible || run.fixed || run.size < 0.5 || run.glyphs.length === 0) continue;
    // Half a degree apart is the same direction.
    const angle = (Math.round((run.angle * 360) / Math.PI) * Math.PI) / 360 + 0;
    const fragments = byAngle.get(angle) ?? [];
    fragments.push(...fragmentsOf(run, page, angle));
    byAngle.set(angle, fragments);
  }

  const blocks: TextBlock[] = [];
  for (const [angle, fragments] of byAngle) {
    const lines = buildLines(fragments).sort((a, b) => a.baseline - b.baseline || a.start - b.start);
    const corners = [
      [0, 0],
      [page.width, 0],
      [0, page.height],
      [page.width, page.height],
    ].map(([x, y]) => toFrame(angle, x, y));
    const edge = {
      left: Math.min(...corners.map(([u]) => u)),
      right: Math.max(...corners.map(([u]) => u)),
      bottom: Math.max(...corners.map(([, v]) => v)),
    };
    const margin = Math.min(...lines.map((line) => line.start)) - edge.left;
    const rightLimit = Math.max(edge.right - Math.max(margin, 12), ...lines.map((line) => line.end));

    const groups: { lines: Line[]; joins: Join[]; columnRight: number; peersAtRight: number }[] = [];
    for (const line of lines) {
      const peers = lines.filter((other) => near(other.start, line.start, 2) && near(other.size, line.size, 0.05 * line.size));
      let joined = false;
      for (const group of [...groups].reverse()) {
        const columnRight = Math.max(group.columnRight, line.end, ...peers.map((peer) => peer.end));
        const join = howToJoin(group.lines, line, columnRight);
        if (!join) continue;
        group.lines.push(line);
        group.joins.push(join);
        group.columnRight = columnRight;
        joined = true;
        break;
      }
      if (joined) continue;
      const columnRight = Math.max(line.end, ...peers.map((peer) => peer.end));
      groups.push({
        lines: [line],
        joins: [],
        columnRight,
        peersAtRight: peers.filter((peer) => near(peer.end, columnRight, 0.75)).length,
      });
    }

    for (const group of groups) {
      const { lines: own, joins } = group;
      const first = own[0];
      const last = own[own.length - 1];
      const single = own.length === 1;
      let align = single ? "left" : alignmentOf(own, joins, group.columnRight, group.peersAtRight);
      const middle = (edge.left + edge.right) / 2;
      if (single && near((first.start + first.end) / 2, middle, 1.5) && first.start > edge.left + margin + 2 * first.size) {
        align = "center";
      }
      const body = align === "left" || align === "justify";
      const left = Math.min(...(body && !single ? own.slice(1) : own).map((line) => line.start));
      const right = body && !single ? group.columnRight : Math.max(...own.map((line) => line.end));
      const top = first.baseline - first.ascent;
      const bottom = last.baseline + last.descent;

      const others = lines.filter((line) => !own.includes(line));
      const beside = others.filter((line) => line.baseline - line.ascent < bottom && line.baseline + line.descent > top);
      const gap = 0.5 * first.size;
      const rightWall = Math.min(rightLimit, ...beside.filter((line) => line.start >= right - 1).map((line) => line.start - gap));
      const leftWall = Math.max(edge.left + margin, ...beside.filter((line) => line.end <= left + 1).map((line) => line.end + gap));
      const floor = Math.min(
        edge.bottom - 12,
        ...others
          .filter((line) => line.baseline > last.baseline + 1 && line.start < right && line.end > left)
          .map((line) => line.baseline - line.ascent),
      );

      const letters: Letter[] = [];
      own.forEach((line, index) => {
        const trimmed = [...line.letters];
        while (trimmed.length > 0 && isBlank(trimmed[trimmed.length - 1].text)) trimmed.pop();
        while (trimmed.length > 0 && isBlank(trimmed[0].text)) trimmed.shift();
        letters.push(...trimmed);
        if (index === own.length - 1) return;
        const before = trimmed[trimmed.length - 1];
        if (joins[index] === "break") letters.push({ text: "\n", style: before.style });
        else if (!before.text.endsWith("-")) letters.push({ text: " ", style: before.style });
      });

      const box = { left: Math.min(left, first.start), right };
      blocks.push({
        id: `t${first.pieces[0].run}-${first.pieces[0].from}`,
        angle,
        left: box.left,
        top,
        width: box.right - box.left,
        height: bottom - top,
        baseline: first.baseline - top,
        leading: single ? 1.2 * first.size : (last.baseline - first.baseline) / (own.length - 1),
        align,
        indent: body && !single ? first.start - left : 0,
        lineCount: own.length,
        roomLeft: Math.max(0, box.left - leftWall),
        roomRight: Math.max(0, rightWall - right),
        roomBelow: Math.max(0, floor - bottom),
        pieces: own.flatMap((line) => line.pieces),
        spans: mergeLetters(letters),
        retypable: own.every((line) => line.readable),
      });
    }
  }
  return blocks;
}

export const blockText = (block: { spans: Span[] }) => block.spans.map((span) => span.text).join("");
