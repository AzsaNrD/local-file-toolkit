import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import wawoff2 from "wawoff2";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const destDir = join(projectRoot, "public");
await mkdir(destDir, { recursive: true });

async function copyInto(destSubdir, ...sourceParts) {
  await copyAs(destSubdir, sourceParts[sourceParts.length - 1], ...sourceParts);
}

async function copyAs(destSubdir, filename, ...sourceParts) {
  const source = join(projectRoot, "node_modules", ...sourceParts);
  const destFolder = destSubdir ? join(destDir, destSubdir) : destDir;
  await mkdir(destFolder, { recursive: true });
  const dest = join(destFolder, filename);
  await copyFile(source, dest);
  console.log(`copied ${filename} -> ${dest}`);
}

// PRD 12.1: pdf.js needs its worker file served locally.
await copyInto(null, "pdfjs-dist", "build", "pdf.worker.min.mjs");

// Not in the PRD, but the same problem: browser-image-compression's web
// worker calls importScripts() on an `options.libURL` that defaults to a
// jsdelivr CDN URL. Left unset, compress-image would silently phone home
// on every run, which breaks NF3/NF5/NF6 (no network for client tools, and
// the app must work fully offline). Serving our own copy and passing
// `libURL: "/browser-image-compression.js"` keeps it local.
await copyInto(null, "browser-image-compression", "dist", "browser-image-compression.js");

// Same problem again, this time for the OCR tool: tesseract.js defaults its
// worker, WASM core, and per-language trained data to jsdelivr CDN URLs.
// These are the "best_int" LSTM-only variants (the default engine, no
// legacy-model bloat) for English and Indonesian, self-hosted so OCR never
// phones home. corePath/langPath/workerPath in ocr.ts point at this folder.
// The language files lose their .gz ending on the way: download managers such as
// Internet Download Manager grab every .gz a page asks for and hand it an empty reply.
await copyInto("tesseract", "tesseract.js", "dist", "worker.min.js");
await copyInto("tesseract", "tesseract.js-core", "tesseract-core-lstm.wasm.js");
await copyInto("tesseract", "tesseract.js-core", "tesseract-core-lstm.wasm");
await copyAs(
  "tesseract/lang-data",
  "eng.traineddata",
  "@tesseract.js-data",
  "eng",
  "4.0.0_best_int",
  "eng.traineddata.gz",
);
await copyAs(
  "tesseract/lang-data",
  "ind.traineddata",
  "@tesseract.js-data",
  "ind",
  "4.0.0_best_int",
  "ind.traineddata.gz",
);

// Edit PDF writes changed text with these. Their letters are as wide as Arial, Times New Roman,
// Courier New, Calibri and Cambria, so a line keeps its length. Each file covers one part of the
// alphabet, and only the parts a text needs are loaded. pdf-lib can only cut a font down to the
// letters in use from a plain TrueType file, so the WOFF2 packing comes off here.
const EDIT_FONTS = ["arimo", "tinos", "cousine", "carlito", "caladea"];
const EDIT_SUBSETS = ["latin", "latin-ext", "vietnamese", "greek", "cyrillic", "extra"];
const EDIT_STYLES = ["400-normal", "400-italic", "700-normal", "700-italic"];

const fontDir = join(destDir, "edit-fonts");
await mkdir(fontDir, { recursive: true });
let converted = 0;
for (const family of EDIT_FONTS) {
  const sourceDir = join(projectRoot, "node_modules", "@fontsource", family);
  const available = new Set(await readdir(join(sourceDir, "files")));
  for (const subset of EDIT_SUBSETS) {
    for (const style of EDIT_STYLES) {
      const name = `${family}-${subset}-${style}`;
      if (!available.has(`${name}.woff2`)) continue;
      const packed = await readFile(join(sourceDir, "files", `${name}.woff2`));
      await writeFile(join(fontDir, `${name}.ttf`), await wawoff2.decompress(packed));
      converted++;
    }
  }
  await copyFile(join(sourceDir, "LICENSE"), join(fontDir, `${family}-LICENSE.txt`));
}
console.log(`unpacked ${converted} fonts -> ${fontDir}`);
