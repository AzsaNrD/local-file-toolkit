import { PDFDict, PDFObjectCopier, PDFPage, type PDFDocument, type PDFPageLeaf } from "pdf-lib";

/**
 * pdf-lib's own `copyPages` gives a copied page a different identity from the one that links to it
 * point at, so every table of contents link would open nothing. Copying by reference keeps them the
 * same page. Copy all pages of one source in a single call for links between them to survive.
 */
export async function copyPagesLinked(
  target: PDFDocument,
  source: PDFDocument,
  indices: number[],
): Promise<PDFPage[]> {
  // Fonts and images added to the source only become real objects on flush.
  await source.flush();
  const copier = PDFObjectCopier.for(source.context, target.context);
  const pages = source.getPages();
  const used = new Set<number>();

  return indices.map((index) => {
    const page = pages[index];
    // One page object cannot sit in two places, so a repeat gets its own.
    const ref = used.has(index) ? target.context.register(copier.copy(page.node)) : copier.copy(page.ref);
    used.add(index);
    return PDFPage.of(target.context.lookup(ref, PDFDict) as PDFPageLeaf, ref, target);
  });
}
