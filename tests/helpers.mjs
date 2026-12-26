import { inflateSync } from "node:zlib";
import { Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { loadPdfForThumbnails } from "./thumbnails-node.mjs";

/** True when the text is anywhere in the file, including compressed parts no page points to. */
export function fileContains(bytes, text) {
  const file = Buffer.from(bytes);
  const hex = Buffer.from(text).toString("hex").toUpperCase();
  const utf16 = Buffer.from(text, "utf16le").swap16().toString("hex").toUpperCase();
  const hit = (part) => {
    const raw = part.toString("latin1");
    const upper = raw.toUpperCase();
    return raw.includes(text) || upper.includes(hex) || upper.includes(utf16);
  };
  if (hit(file)) return true;
  for (let at = file.indexOf("stream"); at !== -1; at = file.indexOf("stream", at + 6)) {
    let start = at + 6;
    if (file[start] === 13) start++;
    if (file[start] === 10) start++;
    try {
      if (hit(inflateSync(file.subarray(start)))) return true;
    } catch {
      // Not a compressed stream.
    }
  }
  return false;
}

export const asFile = async (doc, name = "input.pdf") => new File([await doc.save()], name, { type: "application/pdf" });

export async function bytesOf(result) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message} (${result.error.detail ?? ""})`);
  return new Uint8Array(await (result.output ?? result.outputs[0]).blob.arrayBuffer());
}

/** A document with one line of text per page. */
export async function textDoc(lines, size = [595, 842]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of lines) doc.addPage(size).drawText(line, { x: 50, y: 700, font, size: 14 });
  return doc;
}

export function addLink(doc, fromPage, toPage) {
  const link = doc.context.register(
    doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [50, 690, 300, 715], Dest: [toPage.ref, "Fit"] }),
  );
  fromPage.node.set(PDFName.of("Annots"), doc.context.obj([link]));
}

/** Every piece of text, placed the way a viewer shows the page: origin top-left, y down. */
export async function visibleText(bytes) {
  const pdf = await loadPdfForThumbnails(bytes.slice());
  const found = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    for (const item of (await page.getTextContent()).items) {
      if (!item.str?.trim()) continue;
      const [a, b, , , x, y] = Util.transform(viewport.transform, item.transform);
      const angle = Math.atan2(-b, a);
      found.push({
        page: number,
        text: item.str,
        x,
        y,
        middleX: x + (item.width / 2) * Math.cos(angle),
        middleY: y - (item.width / 2) * Math.sin(angle),
        angle: Math.round((angle * 180) / Math.PI) + 0,
        width: viewport.width,
        height: viewport.height,
      });
    }
  }
  await pdf.loadingTask.destroy();
  return found;
}

/** Bounding box of everything darker than white on a rendered page, in points. */
export async function inkBounds(bytes, pageNumber = 1) {
  const pdf = await loadPdfForThumbnails(bytes.slice());
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) continue;
    const x = (i / 4) % canvas.width;
    const y = Math.floor(i / 4 / canvas.width);
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  }
  await pdf.loadingTask.destroy();
  return { ...bounds, width: canvas.width, height: canvas.height };
}
