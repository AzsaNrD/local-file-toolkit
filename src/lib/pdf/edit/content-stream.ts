import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";

/** One drawing instruction and where its bytes are, operands included. */
export interface Operator {
  op: string;
  start: number;
  end: number;
  /** Byte ranges of the operands, in order. */
  args: [start: number, end: number][];
}

export interface ShowOperator extends Operator {
  /** Name in the resources, without the slash. */
  font: string | null;
  /** The bytes of the strings being shown, after unescaping. */
  codes: Uint8Array;
  /** The plain colour instruction in force ("0 0 0 rg"), or null when it is not a plain one. */
  fill: string | null;
  /** Marked content around it, outermost first; indexes into `StreamNode.marks`. */
  marks: number[];
}

export interface Mark extends Operator {
  tag: string;
  mcid: number | null;
  /** Holds a second copy of the text for screen readers and copying. */
  hidesText: boolean;
}

export interface FormUse extends Operator {
  name: string;
  /** Null for a form that could not be read. */
  child: StreamNode | null;
}

/** The page's own instructions, or those of a form it draws. */
export interface StreamNode {
  bytes: Uint8Array;
  resources: PDFDict | undefined;
  /** Null for the page itself. */
  stream: PDFStream | null;
  operators: Operator[];
  shows: ShowOperator[];
  forms: FormUse[];
  marks: Mark[];
  /** Restores missing at the end, and saves missing at the start. */
  unclosedSaves: number;
  missingSaves: number;
}

const N = (name: string) => PDFName.of(name);
export const latin1 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
};

export function toBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export function joinBytes(parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

const isSpace = (byte: number) => byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32;
// ( ) < > [ ] { } / %
const DELIMITERS = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

/** Splits a content stream into instructions without changing a byte of it. */
export function readOperators(bytes: Uint8Array): Operator[] {
  const operators: Operator[] = [];
  const length = bytes.length;
  let args: [number, number][] = [];
  let depth = 0;
  let nestStart = 0;
  let i = 0;

  const operand = (start: number, end: number) => {
    if (depth === 0) args.push([start, end]);
  };
  const open = (size: number) => {
    if (depth++ === 0) nestStart = i;
    i += size;
  };
  const close = (size: number) => {
    i += size;
    if (depth > 0 && --depth === 0) args.push([nestStart, i]);
  };

  while (i < length) {
    const byte = bytes[i];
    if (isSpace(byte)) {
      i++;
    } else if (byte === 37) {
      while (i < length && bytes[i] !== 10 && bytes[i] !== 13) i++;
    } else if (byte === 40) {
      const start = i;
      let parens = 0;
      do {
        if (bytes[i] === 92) i++;
        else if (bytes[i] === 40) parens++;
        else if (bytes[i] === 41) parens--;
        i++;
      } while (parens > 0 && i < length);
      operand(start, i);
    } else if (byte === 60 && bytes[i + 1] !== 60) {
      const start = i;
      while (i < length && bytes[i] !== 62) i++;
      operand(start, ++i);
    } else if (byte === 60) {
      open(2);
    } else if (byte === 62) {
      close(bytes[i + 1] === 62 ? 2 : 1);
    } else if (byte === 91 || byte === 123) {
      open(1);
    } else if (byte === 93 || byte === 125) {
      close(1);
    } else {
      const start = i++;
      while (i < length && !isSpace(bytes[i]) && !DELIMITERS.has(bytes[i])) i++;
      const word = latin1(bytes.subarray(start, i));
      if (byte === 47 || /^[+-]?[\d.]/.test(word) || word === "true" || word === "false" || word === "null") {
        operand(start, i);
        continue;
      }
      if (word === "ID") {
        // Picture bytes can look like anything, so only a stand-alone EI ends them.
        i++;
        while (
          i < length &&
          !(isSpace(bytes[i]) && bytes[i + 1] === 69 && bytes[i + 2] === 73 && (i + 3 >= length || isSpace(bytes[i + 3])))
        ) {
          i++;
        }
        i = Math.min(length, i + 3);
      }
      operators.push({ op: word, start: args[0]?.[0] ?? start, end: i, args });
      args = [];
      depth = 0;
    }
  }
  return operators;
}

const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };

/** The bytes inside every string of an operand, joined. */
export function readStrings(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] === 40) {
      let parens = 1;
      i++;
      while (i < bytes.length) {
        const byte = bytes[i++];
        if (byte === 92) {
          const next = bytes[i++];
          const letter = String.fromCharCode(next);
          if (next >= 48 && next <= 55) {
            let value = next - 48;
            for (let digits = 1; digits < 3 && bytes[i] >= 48 && bytes[i] <= 55; digits++) value = value * 8 + bytes[i++] - 48;
            out.push(value & 255);
          } else if (next === 13) {
            if (bytes[i] === 10) i++;
          } else if (next !== 10) {
            out.push(ESCAPES[letter] ?? next);
          }
          continue;
        }
        if (byte === 40) parens++;
        else if (byte === 41 && --parens === 0) break;
        out.push(byte);
      }
    } else if (bytes[i] === 60) {
      let hex = "";
      for (i++; i < bytes.length && bytes[i] !== 62; i++) if (!isSpace(bytes[i])) hex += String.fromCharCode(bytes[i]);
      if (hex.length % 2) hex += "0";
      for (let at = 0; at < hex.length; at += 2) out.push(parseInt(hex.slice(at, at + 2), 16) || 0);
      i++;
    } else {
      i++;
    }
  }
  return Uint8Array.from(out);
}

function streamBytes(stream: PDFObject | undefined): Uint8Array {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  if (stream instanceof PDFContentStream) return stream.getUnencodedContents();
  throw new Error("unreadable content stream");
}

function pageBytes(context: PDFContext, page: PDFPage): Uint8Array {
  const contents = context.lookup(page.node.get(N("Contents")));
  if (!contents) return new Uint8Array();
  const streams = contents instanceof PDFArray ? contents.asArray().map((item) => context.lookup(item)) : [contents];
  // An instruction may not run on from one part to the next, so a line break between them is safe.
  return joinBytes(streams.flatMap((stream) => [streamBytes(stream), toBytes("\n")]));
}

const SHOW = new Set(["Tj", "TJ", "'", '"']);
const PLAIN_FILL = new Set(["g", "rg", "k"]);
const OTHER_FILL = new Set(["cs", "sc", "scn"]);
const HIDDEN_TEXT = /\/(ActualText|Alt|E)(?![A-Za-z])/;

function readNode(
  context: PDFContext,
  bytes: Uint8Array,
  resources: PDFDict | undefined,
  stream: PDFStream | null,
  outer: PDFStream[],
  inherited: { font: string | null; fill: string | null },
): StreamNode {
  const operators = readOperators(bytes);
  const node: StreamNode = { bytes, resources, stream, operators, shows: [], forms: [], marks: [], unclosedSaves: 0, missingSaves: 0 };
  const text = (range: [number, number] | undefined) => (range ? latin1(bytes.subarray(range[0], range[1])) : "");
  let state = { ...inherited };
  const saved: (typeof state)[] = [];
  const openMarks: (number | null)[] = [];

  for (const operator of operators) {
    const { op, args } = operator;
    if (op === "q") {
      saved.push({ ...state });
    } else if (op === "Q") {
      const previous = saved.pop();
      if (previous) state = previous;
      else node.missingSaves++;
    } else if (op === "Tf") {
      state.font = text(args[0]).slice(1);
    } else if (PLAIN_FILL.has(op)) {
      state.fill = `${args.map(text).join(" ")} ${op}`;
    } else if (OTHER_FILL.has(op)) {
      state.fill = null;
    } else if (op === "BMC") {
      openMarks.push(null);
    } else if (op === "BDC") {
      const property = text(args[1]);
      let mcid = /\/MCID\s+(\d+)/.exec(property)?.[1] ?? null;
      let hidesText = HIDDEN_TEXT.test(property);
      if (property.startsWith("/")) {
        const properties = resources?.lookup(N("Properties"));
        const dict = properties instanceof PDFDict ? properties.lookup(N(property.slice(1))) : undefined;
        if (dict instanceof PDFDict) {
          mcid = dict.get(N("MCID"))?.toString() ?? null;
          hidesText = ["ActualText", "Alt", "E"].some((key) => dict.has(N(key)));
        }
      }
      openMarks.push(node.marks.length);
      node.marks.push({ ...operator, tag: text(args[0]).slice(1), mcid: mcid === null ? null : Number(mcid), hidesText });
    } else if (op === "EMC") {
      openMarks.pop();
    } else if (SHOW.has(op)) {
      const operand = args[args.length - 1];
      node.shows.push({
        ...operator,
        ...state,
        codes: operand ? readStrings(bytes.subarray(operand[0], operand[1])) : new Uint8Array(),
        marks: openMarks.filter((mark) => mark !== null),
      });
    } else if (op === "Do") {
      const name = text(args[0]).slice(1);
      const xObjects = resources?.lookup(N("XObject"));
      const target = xObjects instanceof PDFDict ? xObjects.lookup(N(name)) : undefined;
      if (!(target instanceof PDFStream) || target.dict.lookup(N("Subtype")) !== N("Form")) continue;
      let child: StreamNode | null = null;
      if (!outer.includes(target)) {
        const own = target.dict.lookup(N("Resources"));
        child = readNode(context, streamBytes(target), own instanceof PDFDict ? own : resources, target, [...outer, target], state);
      }
      node.forms.push({ ...operator, name, child });
    }
  }
  node.unclosedSaves = saved.length;
  return node;
}

/** Reads a page's instructions, following the forms it draws. Throws when a stream cannot be read. */
export function readPageStream(context: PDFContext, page: PDFPage): StreamNode {
  return readNode(context, pageBytes(context, page), page.node.Resources(), null, [], { font: null, fill: "0 g" });
}

export interface ShowSite {
  node: StreamNode;
  show: ShowOperator;
}

/** Every text instruction in drawing order, the ones inside forms included. */
export function listShows(node: StreamNode): ShowSite[] {
  const steps = [
    ...node.shows.map((show) => ({ at: show.start, sites: [{ node, show }] })),
    ...node.forms.map((form) => ({ at: form.start, sites: form.child ? listShows(form.child) : [] })),
  ];
  return steps.sort((a, b) => a.at - b.at).flatMap((step) => step.sites);
}

export interface Replacement {
  start: number;
  end: number;
  text: string;
}

export function replaceRanges(bytes: Uint8Array, replacements: Replacement[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const { start, end, text } of [...replacements].sort((a, b) => a.start - b.start)) {
    parts.push(bytes.subarray(at, start), toBytes(text));
    at = end;
  }
  parts.push(bytes.subarray(at));
  return joinBytes(parts);
}
