import type { PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { errors, fromPdfJsError, type AppError } from "@/lib/errors";
import { translate } from "@/lib/i18n";
import type { OutputFile } from "@/lib/types";
import { copyPagesLinked } from "../copy-pages";
import { basenameOf, loadPdf, savePdfAsOutputFile } from "../load";
import { readSignatures } from "../signatures";
import { applyPageEdits, type ApplyReport } from "./apply";
import { findBlocks, type TextBlock } from "./blocks";
import { hasEdits, type PageEdits } from "./edits";
import { readPageStream } from "./content-stream";
import { loadEditFont, type FontLoader } from "./fonts";
import { findGraphics, type Graphic } from "./graphics";
import { readPageRuns, type PageRuns } from "./text-runs";

export interface PageView {
  number: number;
  width: number;
  height: number;
  runs: PageRuns;
  blocks: TextBlock[];
  graphics: Graphic[];
  /** The words are part of a picture: nothing here can be retyped. */
  scanned: boolean;
}

export interface RenderedPage {
  url: string;
  /** Null for a page without edits. */
  report: ApplyReport | null;
}

interface LoadedPage {
  view: PageView;
  /** This page alone as a PDF, so an edit in a long document redraws as fast as in a short one. */
  bytes: Uint8Array;
}

const KEPT_PAGES = 12;

/** One opened PDF. Edits are always applied to the original, never to an earlier result. */
export class EditSession {
  readonly pageCount: number;
  /** Any change breaks a digital signature, which people should know beforehand. */
  readonly signed: boolean;
  private readonly file: File;
  private readonly doc: PDFDocument;
  private readonly pdf: PDFDocumentProxy;
  private readonly loadFont: FontLoader;
  private readonly pages = new Map<number, Promise<LoadedPage>>();

  private constructor(file: File, doc: PDFDocument, pdf: PDFDocumentProxy, loadFont: FontLoader) {
    this.file = file;
    this.doc = doc;
    this.pdf = pdf;
    this.loadFont = loadFont;
    this.pageCount = doc.getPageCount();
    this.signed = readSignatures(doc, file.size).some((signature) => signature.signed);
  }

  static async open(
    file: File,
    loadFont: FontLoader = loadEditFont,
  ): Promise<{ ok: true; session: EditSession } | { ok: false; error: AppError }> {
    const loaded = await loadPdf(await file.arrayBuffer());
    if (!loaded.ok) return loaded;
    try {
      const { loadPdfForThumbnails } = await import("../thumbnails");
      const pdf = await loadPdfForThumbnails(await file.arrayBuffer());
      return { ok: true, session: new EditSession(file, loaded.doc, pdf, loadFont) };
    } catch (thrown) {
      return { ok: false, error: fromPdfJsError(thrown) };
    }
  }

  close(): void {
    void this.pdf.loadingTask.destroy();
  }

  private load(number: number): Promise<LoadedPage> {
    let page = this.pages.get(number);
    if (!page) {
      page = this.readPage(number);
      page.catch(() => this.pages.delete(number));
    }
    // Moved to the end, so the page dropped below is the one not seen for longest.
    this.pages.delete(number);
    this.pages.set(number, page);
    if (this.pages.size > KEPT_PAGES) this.pages.delete(this.pages.keys().next().value!);
    return page;
  }

  private async readPage(number: number): Promise<LoadedPage> {
    const { PDFDocument } = await import("pdf-lib");
    const { loadPdfForThumbnails } = await import("../thumbnails");
    const single = await PDFDocument.create();
    const [copy] = await copyPagesLinked(single, this.doc, [number - 1]);
    single.addPage(copy);
    const bytes = await single.save();
    const pdf = await loadPdfForThumbnails(new Uint8Array(bytes).buffer);
    const doc = await PDFDocument.load(bytes);
    const runs = await readPageRuns(doc, pdf, 1);
    await pdf.loadingTask.destroy();
    const blocks = findBlocks(runs);
    const scanned = !runs.locked && blocks.length === 0 && (runs.runs.some((run) => run.invisible) || hasPictures(copy));
    return { bytes, view: { number, width: runs.width, height: runs.height, runs, blocks, graphics: graphicsOf(doc, runs), scanned } };
  }

  async view(number: number): Promise<PageView> {
    return (await this.load(number)).view;
  }

  /** Draws a page the way the saved file will show it, because it is drawn from that file. */
  async render(number: number, edits: PageEdits | undefined, pixelWidth: number): Promise<RenderedPage> {
    const { loadPdfForThumbnails, renderThumbnail } = await import("../thumbnails");
    if (!hasEdits(edits)) return { url: await renderThumbnail(this.pdf, number, pixelWidth), report: null };

    const { PDFDocument } = await import("pdf-lib");
    const { bytes, view } = await this.load(number);
    const doc = await PDFDocument.load(bytes);
    const report = await applyPageEdits(doc, doc.getPage(0), view.runs, view.blocks, edits, this.loadFont);
    const pdf = await loadPdfForThumbnails(new Uint8Array(await doc.save()).buffer);
    try {
      return { url: await renderThumbnail(pdf, 1, pixelWidth), report };
    } finally {
      await pdf.loadingTask.destroy();
    }
  }

  async save(
    pages: Record<number, PageEdits>,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ ok: true; output: OutputFile } | { ok: false; error: AppError }> {
    const edited = Object.entries(pages).filter(([, edits]) => hasEdits(edits));
    if (edited.length === 0) return { ok: false, error: errors.invalidInput(translate("Change something on a page first.")) };
    const loaded = await loadPdf(await this.file.arrayBuffer());
    if (!loaded.ok) return loaded;
    const { doc } = loaded;
    let done = 0;
    for (const [key, edits] of edited) {
      const { view } = await this.load(Number(key));
      await applyPageEdits(doc, doc.getPage(Number(key) - 1), view.runs, view.blocks, edits, this.loadFont);
      onProgress?.(++done, edited.length);
    }
    return { ok: true, output: await savePdfAsOutputFile(doc, `${basenameOf(this.file.name)}-edited.pdf`) };
  }
}

/** Without them a page can still be edited, so a stream that cannot be read is no reason to stop. */
function graphicsOf(doc: PDFDocument, page: PageRuns): Graphic[] {
  try {
    return findGraphics(doc.context, readPageStream(doc.context, doc.getPage(0)), page).map(
      ({ id, kind, x, y, width, height, backdrop }) => ({ id, kind, x, y, width, height, backdrop }),
    );
  } catch {
    return [];
  }
}

function hasPictures(page: Awaited<ReturnType<typeof copyPagesLinked>>[number]): boolean {
  const list = page.node.Resources()?.toString() ?? "";
  return list.includes("/XObject");
}
