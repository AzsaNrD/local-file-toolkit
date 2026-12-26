import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function loadPdfForThumbnails(bytes) {
  return getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
}
