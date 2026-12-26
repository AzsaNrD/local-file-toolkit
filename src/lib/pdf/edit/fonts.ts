import type { PDFDocument, PDFFont } from "pdf-lib";

/** The five families kept in `public/edit-fonts`, each as wide as a font people know. */
export type EditFamily = "arimo" | "tinos" | "cousine" | "carlito" | "caladea";

export const EDIT_FAMILIES: { value: EditFamily; label: string }[] = [
  { value: "arimo", label: "Arimo (as wide as Arial)" },
  { value: "tinos", label: "Tinos (as wide as Times New Roman)" },
  { value: "carlito", label: "Carlito (as wide as Calibri)" },
  { value: "caladea", label: "Caladea (as wide as Cambria)" },
  { value: "cousine", label: "Cousine (as wide as Courier New)" },
];

const SUBSETS = ["latin", "latin-ext", "vietnamese", "greek", "cyrillic", "extra"];

export interface FontFace {
  family: EditFamily;
  bold: boolean;
  italic: boolean;
}

export function fontFileNames({ family, bold, italic }: FontFace): string[] {
  const style = `${bold ? 700 : 400}-${italic ? "italic" : "normal"}`;
  return SUBSETS.filter((subset) => family !== "caladea" || subset.startsWith("latin") || subset === "extra").map(
    (subset) => `${family}-${subset}-${style}`,
  );
}

const FIXED_PITCH = 1;
const SERIF = 2;
const ITALIC = 64;
const FORCE_BOLD = 1 << 18;

/** Works out the closest family from what the file says about a font. */
export function describeFont(baseFont: string, flags: number, weight: number): FontFace & { name: string } {
  const name = baseFont.replace(/^[A-Z]{6}\+/, "");
  const plain = name.toLowerCase().replace(/[\s_]/g, "");
  let family: EditFamily;
  if (/calibri|carlito/.test(plain)) family = "carlito";
  else if (/cambria|caladea/.test(plain)) family = "caladea";
  else if (/courier|consol|mono|cousine|typewriter/.test(plain) || flags & FIXED_PITCH) family = "cousine";
  else if (/arial|helvetica|sans|verdana|tahoma|segoe|aptos|roboto|inter/.test(plain)) family = "arimo";
  else if (/times|serif|georgia|garamond|palatino|roman|cmr|book|minion/.test(plain) || flags & SERIF) family = "tinos";
  else family = "arimo";
  return {
    name,
    family,
    bold: /bold|black|heavy|semibold|demi/.test(plain) || weight >= 600 || (flags & FORCE_BOLD) !== 0,
    italic: /italic|oblique/.test(plain) || (flags & ITALIC) !== 0,
  };
}

export type FontLoader = (fileName: string) => Promise<Uint8Array>;

const cache = new Map<string, Promise<Uint8Array>>();

/** Fonts come from this app's own server, so editing works without internet. */
export const loadEditFont: FontLoader = (fileName) => {
  let bytes = cache.get(fileName);
  if (!bytes) {
    bytes = fetch(`/edit-fonts/${fileName}.ttf`).then(async (response) => {
      if (!response.ok) throw new Error(`font ${fileName}: ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    });
    bytes.catch(() => cache.delete(fileName));
    cache.set(fileName, bytes);
  }
  return bytes;
};

export interface FontPart {
  font: PDFFont;
  text: string;
}

/** Embeds the fonts one document needs, and only the parts of the alphabet its text uses. */
export class FontBox {
  private readonly embedded = new Map<string, Promise<{ font: PDFFont; letters: Set<number> }>>();
  private ready: Promise<void> | null = null;
  private readonly doc: PDFDocument;
  private readonly load: FontLoader;

  constructor(doc: PDFDocument, load: FontLoader) {
    this.doc = doc;
    this.load = load;
  }

  private embed(fileName: string) {
    let entry = this.embedded.get(fileName);
    if (!entry) {
      entry = (async () => {
        this.ready ??= import("@pdf-lib/fontkit").then(({ default: fontkit }) => this.doc.registerFontkit(fontkit));
        await this.ready;
        const font = await this.doc.embedFont(await this.load(fileName), { subset: true, features: { liga: false } });
        return { font, letters: new Set(font.getCharacterSet()) };
      })();
      this.embedded.set(fileName, entry);
    }
    return entry;
  }

  /** Splits text over the files that can write it. Letters none of them has come back in `missing`. */
  async split(text: string, face: FontFace): Promise<{ parts: FontPart[]; missing: string[] }> {
    const parts: FontPart[] = [];
    const missing: string[] = [];
    for (const letter of text) {
      const code = letter.codePointAt(0)!;
      const last = parts[parts.length - 1];
      let font: PDFFont | null = null;
      for (const fileName of fontFileNames(face)) {
        const entry = await this.embed(fileName);
        if (!entry.letters.has(code)) continue;
        font = entry.font;
        break;
      }
      if (!font) missing.push(letter);
      else if (last?.font === font) last.text += letter;
      else parts.push({ font, text: letter });
    }
    return { parts, missing };
  }
}
