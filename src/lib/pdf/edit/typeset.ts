import type { TextAlign } from "./blocks";

/** One letter (or joined letters) ready to be placed. `Ink` says how to draw it. */
export interface Glyph<Ink> {
  text: string;
  width: number;
  ink: Ink;
}

export interface PlacedText<Ink> {
  ink: Ink;
  glyphs: Glyph<Ink>[];
  /** From the left edge of the box. */
  x: number;
  /** Added after every space on this line, to fill it out. */
  spaceExtra: number;
}

export interface TypesetLine<Ink> {
  /** From the first baseline down. */
  y: number;
  width: number;
  parts: PlacedText<Ink>[];
}

export interface TypesetOptions {
  width: number;
  align: TextAlign;
  indent: number;
  leading: number;
}

// Letter widths in a file are rounded, so a line that was full must be allowed to be full again.
const SLACK = 0.6;

const widthOf = <Ink>(glyphs: Glyph<Ink>[]) => glyphs.reduce((sum, glyph) => sum + glyph.width, 0);
const isSpace = (text: string) => text === " " || text === "\t";

function trimEnd<Ink>(glyphs: Glyph<Ink>[]): Glyph<Ink>[] {
  let end = glyphs.length;
  while (end > 0 && isSpace(glyphs[end - 1].text)) end--;
  return glyphs.slice(0, end);
}

/** Breaks text into lines that fit, the way a word processor does. `"\n"` starts a new line. */
export function typeset<Ink>(glyphs: Glyph<Ink>[], options: TypesetOptions): TypesetLine<Ink>[] {
  const { width, align, indent, leading } = options;
  const lines: { glyphs: Glyph<Ink>[]; first: boolean; ends: boolean }[] = [];
  let line: Glyph<Ink>[] = [];
  let first = true;
  const room = () => width + SLACK - Math.max(0, first ? indent : -indent);
  const finish = (ends: boolean) => {
    lines.push({ glyphs: line, first, ends });
    line = [];
    first = false;
  };

  for (let i = 0; i < glyphs.length; ) {
    if (glyphs[i].text === "\n") {
      finish(true);
      i++;
      continue;
    }
    if (isSpace(glyphs[i].text)) {
      line.push(glyphs[i++]);
      continue;
    }
    let end = i;
    // A hyphen ends a part that may be left behind on the line.
    while (end < glyphs.length && !isSpace(glyphs[end].text) && glyphs[end].text !== "\n") {
      if (glyphs[end++].text === "-" && end - i > 1) break;
    }
    let word = glyphs.slice(i, end);
    i = end;
    if (widthOf(line) + widthOf(word) > room() && trimEnd(line).length > 0) finish(false);
    // A word longer than a whole line is cut, so it never runs off the page.
    while (widthOf(word) > room() && word.length > 1) {
      let fits = 1;
      while (fits < word.length && widthOf(word.slice(0, fits + 1)) <= room()) fits++;
      line = word.slice(0, fits);
      word = word.slice(fits);
      finish(false);
    }
    line.push(...word);
  }
  finish(true);

  return lines.map(({ glyphs: own, first: isFirst, ends }, index) => {
    const kept = trimEnd(own);
    const natural = widthOf(kept);
    const start = isFirst ? Math.max(0, indent) : indent < 0 ? -indent : 0;
    const spaces = kept.filter((glyph) => isSpace(glyph.text)).length;
    const free = width - start - natural;
    const spaceExtra = align === "justify" && !ends && spaces > 0 && free > 0 ? free / spaces : 0;
    let x = start;
    if (align === "center") x = (width - natural) / 2;
    else if (align === "right") x = width - natural;

    const parts: PlacedText<Ink>[] = [];
    for (const glyph of kept) {
      const last = parts[parts.length - 1];
      if (last?.ink === glyph.ink) last.glyphs.push(glyph);
      else parts.push({ ink: glyph.ink, glyphs: [glyph], x, spaceExtra });
      x += glyph.width + (isSpace(glyph.text) ? spaceExtra : 0);
    }
    return { y: index * leading, width: natural + spaces * spaceExtra, parts };
  });
}
