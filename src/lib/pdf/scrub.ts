import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPageLeaf,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

const N = (name: string) => PDFName.of(name);

function dictOf(object: PDFObject | undefined): PDFDict | undefined {
  if (object instanceof PDFDict) return object;
  if (object instanceof PDFStream) return object.dict;
  return undefined;
}

/** Runs `keep` over an array in place. Returns how many entries were dropped. */
function filterArray(array: PDFArray, keep: (item: PDFObject) => boolean): number {
  let dropped = 0;
  for (let i = array.size() - 1; i >= 0; i--) {
    if (!keep(array.get(i))) {
      array.remove(i);
      dropped++;
    }
  }
  return dropped;
}

interface LivePage {
  ref: PDFRef;
  node: PDFPageLeaf;
}

/** Read from the page tree itself: pdf-lib's `getPages` still lists a page after `removePage`. */
function livePages(doc: PDFDocument): LivePage[] {
  const pages: LivePage[] = [];
  doc.catalog.Pages().traverse((node, ref) => {
    if (node instanceof PDFPageLeaf) pages.push({ ref, node });
  });
  return pages;
}

function annotationRefs(page: PDFDict): PDFRef[] {
  const annots = page.lookup(N("Annots"));
  if (!(annots instanceof PDFArray)) return [];
  return annots.asArray().filter((item): item is PDFRef => item instanceof PDFRef);
}

/**
 * Finds what belongs only to pages that are no longer in the document: the pages themselves,
 * their annotations, and the form fields shown nowhere else.
 */
function collectDead(doc: PDFDocument, pages: LivePage[]): Set<PDFRef> {
  const { context } = doc;
  const dead = new Set<PDFRef>();
  const objects = context.enumerateIndirectObjects();

  const live = new Set(pages.map((page) => page.ref));
  const deadPages: PDFDict[] = [];
  for (const [ref, object] of objects) {
    if (!(object instanceof PDFPageLeaf) || live.has(ref)) continue;
    dead.add(ref);
    deadPages.push(object);
  }

  const shown = new Set<PDFRef>();
  for (const page of pages) for (const ref of annotationRefs(page.node)) shown.add(ref);
  for (const page of deadPages) {
    for (const ref of annotationRefs(page)) if (!shown.has(ref)) dead.add(ref);
  }

  // Copied pages arrive without the form that owned their fields, so the only way another page's
  // field can be here is by being dragged along through a shared parent. A file edited in place
  // keeps its form, and may hold fields that are deliberately not on any page.
  const hasForm = doc.catalog.has(N("AcroForm"));
  const liveFields = new Set<PDFRef>();
  for (const start of shown) {
    let current: PDFRef | undefined = start;
    while (current && !liveFields.has(current)) {
      liveFields.add(current);
      const parent: PDFObject | undefined = dictOf(context.lookup(current))?.get(N("Parent"));
      current = parent instanceof PDFRef ? parent : undefined;
    }
  }
  for (const [ref, object] of objects) {
    if (!(object instanceof PDFDict) || shown.has(ref) || dead.has(ref)) continue;
    const subtype = object.get(N("Subtype"));
    if (subtype === N("Widget")) {
      const page = object.get(N("P"));
      if (!hasForm || (page instanceof PDFRef && dead.has(page))) dead.add(ref);
    } else if (!hasForm && !subtype && !object.has(N("S")) && !liveFields.has(ref)) {
      if (object.has(N("FT")) || (object.has(N("T")) && object.has(N("Kids")))) dead.add(ref);
    }
  }

  // A field whose every widget went with the removed pages goes too, value included.
  for (let changed = dead.size > 0; changed; ) {
    changed = false;
    for (const [ref, object] of objects) {
      if (!(object instanceof PDFDict) || dead.has(ref) || object.has(N("S"))) continue;
      if (!object.has(N("T")) && !object.has(N("FT"))) continue;
      const kids = object.lookup(N("Kids"));
      if (!(kids instanceof PDFArray)) continue;
      const dropped = filterArray(kids, (kid) => !(kid instanceof PDFRef && dead.has(kid)));
      if (dropped > 0 && kids.size() === 0) {
        dead.add(ref);
        changed = true;
      }
    }
  }

  const form = dictOf(doc.catalog.lookup(N("AcroForm")));
  for (const key of ["Fields", "CO"]) {
    const list = form?.lookup(N(key));
    if (list instanceof PDFArray) filterArray(list, (item) => !(item instanceof PDFRef && dead.has(item)));
  }
  return dead;
}

/**
 * The tag tree used by screen readers repeats page text in its own entries, so tags of a removed
 * page are removed with it.
 */
function pruneStructure(doc: PDFDocument, dead: Set<PDFRef>): void {
  const { context } = doc;
  const root = dictOf(doc.catalog.lookup(N("StructTreeRoot")));
  if (!root) return;
  const isDead = (object: PDFObject | undefined) => object instanceof PDFRef && dead.has(object);
  const seen = new Set<PDFDict>();

  function keepElement(element: PDFDict, inheritedPage: PDFObject | undefined): boolean {
    if (seen.has(element)) return true;
    seen.add(element);
    const page = element.get(N("Pg")) ?? inheritedPage;

    const keepKid = (kid: PDFObject): boolean => {
      const value = context.lookup(kid);
      if (!(value instanceof PDFDict)) return !isDead(page);
      const type = value.get(N("Type"));
      if (type === N("MCR") || type === N("OBJR")) {
        return !isDead(value.get(N("Pg")) ?? page) && !isDead(value.get(N("Obj")));
      }
      const keep = keepElement(value, page);
      if (!keep && kid instanceof PDFRef) dead.add(kid);
      return keep;
    };

    const kids = element.get(N("K"));
    if (!kids) return !isDead(element.get(N("Pg")));
    const list = context.lookup(kids);
    if (!(list instanceof PDFArray)) return keepKid(kids);
    const dropped = filterArray(list, keepKid);
    if (dropped > 0) {
      // These hold the text of the whole element, including the part that was just removed.
      for (const key of ["ActualText", "Alt", "E", "T"]) element.delete(N(key));
    }
    return dropped === 0 || list.size() > 0;
  }

  if (!keepElement(root, undefined)) doc.catalog.delete(N("StructTreeRoot"));
}

/** Resolves a named destination through the old-style dictionary or the name tree. */
function namedDestination(doc: PDFDocument, name: PDFObject): PDFObject | undefined {
  const { context, catalog } = doc;
  if (name instanceof PDFName) return dictOf(catalog.lookup(N("Dests")))?.lookup(name);
  if (!(name instanceof PDFString || name instanceof PDFHexString)) return undefined;
  const wanted = name.decodeText();

  function search(node: PDFDict | undefined, depth: number): PDFObject | undefined {
    if (!node || depth > 32) return undefined;
    const names = node.lookup(N("Names"));
    if (names instanceof PDFArray) {
      for (let i = 0; i + 1 < names.size(); i += 2) {
        const key = names.lookup(i);
        if ((key instanceof PDFString || key instanceof PDFHexString) && key.decodeText() === wanted) {
          return names.lookup(i + 1);
        }
      }
    }
    const kids = node.lookup(N("Kids"));
    if (kids instanceof PDFArray) {
      for (const kid of kids.asArray()) {
        const found = search(dictOf(context.lookup(kid)), depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  }
  return search(dictOf(dictOf(catalog.lookup(N("Names")))?.lookup(N("Dests"))), 0);
}

/** A bookmark's title is usually the removed page's heading, so bookmarks to removed pages go too. */
function pruneOutline(doc: PDFDocument, dead: Set<PDFRef>): void {
  const root = dictOf(doc.catalog.lookup(N("Outlines")));
  if (!root) return;

  function pointsToDeadPage(item: PDFDict): boolean {
    const action = dictOf(item.lookup(N("A")));
    let target: PDFObject | undefined =
      item.lookup(N("Dest")) ?? (action?.get(N("S")) === N("GoTo") ? action.lookup(N("D")) : undefined);
    if (target && !(target instanceof PDFArray)) target = namedDestination(doc, target);
    if (target instanceof PDFDict) target = target.lookup(N("D"));
    if (!(target instanceof PDFArray) || target.size() === 0) return false;
    const page = target.get(0);
    return page instanceof PDFRef && dead.has(page);
  }

  const seen = new Set<PDFRef>();
  /** Relinks the kept children of `parent` and returns how many rows they show when open. */
  function prune(parent: PDFDict): number {
    const kept: { ref: PDFRef; item: PDFDict }[] = [];
    let rows = 0;
    let next = parent.get(N("First"));
    while (next instanceof PDFRef && !seen.has(next)) {
      seen.add(next);
      const item = dictOf(doc.context.lookup(next));
      if (!item) break;
      const following = item.get(N("Next"));
      const childRows = item.has(N("First")) ? prune(item) : 0;
      const gone = pointsToDeadPage(item);
      if (gone && childRows === 0) {
        dead.add(next);
      } else {
        if (gone) {
          item.delete(N("Dest"));
          item.delete(N("A"));
        }
        kept.push({ ref: next, item });
        const count = item.lookup(N("Count"));
        rows += 1 + (count instanceof PDFNumber && count.asNumber() > 0 ? childRows : 0);
      }
      next = following;
    }

    kept.forEach(({ item }, index) => {
      const previous = kept[index - 1];
      const after = kept[index + 1];
      if (previous) item.set(N("Prev"), previous.ref);
      else item.delete(N("Prev"));
      if (after) item.set(N("Next"), after.ref);
      else item.delete(N("Next"));
    });
    if (kept.length === 0) {
      for (const key of ["First", "Last", "Count"]) parent.delete(N(key));
      return 0;
    }
    parent.set(N("First"), kept[0].ref);
    parent.set(N("Last"), kept[kept.length - 1].ref);
    const count = parent.lookup(N("Count"));
    // A negative count marks a collapsed bookmark.
    const closed = count instanceof PDFNumber && count.asNumber() < 0;
    parent.set(N("Count"), PDFNumber.of(closed ? -rows : rows));
    return rows;
  }

  if (prune(root) === 0) doc.catalog.delete(N("Outlines"));
}

/** Marks everything the document can still reach, cutting refs to removed objects on the way. */
function markReachable(context: PDFContext, dead: Set<PDFRef>): Set<PDFRef> {
  const reachable = new Set<PDFRef>();
  const visited = new Set<PDFObject>();
  const queue: PDFObject[] = [];

  const isDead = (value: PDFObject) => value instanceof PDFRef && dead.has(value);
  function follow(value: PDFObject): void {
    if (value instanceof PDFRef) {
      if (reachable.has(value)) return;
      reachable.add(value);
      const object = context.lookup(value);
      if (object) queue.push(object);
    } else if (value instanceof PDFDict || value instanceof PDFArray || value instanceof PDFStream) {
      queue.push(value);
    }
  }

  const { Root, Info, Encrypt, ID } = context.trailerInfo;
  for (const start of [Root, Info, Encrypt, ID]) if (start) follow(start);

  while (queue.length > 0) {
    const object = queue.pop()!;
    if (visited.has(object)) continue;
    visited.add(object);

    if (object instanceof PDFArray) {
      for (let i = 0; i < object.size(); i++) {
        // A position in an array means something, so the slot stays and is emptied.
        if (isDead(object.get(i))) object.set(i, PDFNull);
        else follow(object.get(i));
      }
    } else if (object instanceof PDFInvalidObject) {
      // Kept as raw bytes by the parser, so its refs can only be read as text.
      const bytes = new Uint8Array(object.sizeInBytes());
      object.copyBytesInto(bytes, 0);
      for (const match of new TextDecoder("latin1").decode(bytes).matchAll(/(\d+)\s+(\d+)\s+R\b/g)) {
        follow(PDFRef.of(Number(match[1]), Number(match[2])));
      }
    } else {
      const dict = dictOf(object);
      for (const [key, value] of dict?.entries() ?? []) {
        if (isDead(value)) dict!.delete(key);
        else follow(value);
      }
    }
  }
  return reachable;
}

function streamText(stream: PDFObject | undefined): string {
  if (stream instanceof PDFContentStream) return new TextDecoder("latin1").decode(stream.getUnencodedContents());
  if (stream instanceof PDFRawStream) return new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
  throw new Error("unreadable content stream");
}

/**
 * Many files share one resource list between all pages, which would carry the pictures of a removed
 * page along with every page that stays. Each page gets its own list holding only the pictures and
 * forms it draws. When a page cannot be read with certainty its list is left alone.
 */
function dropUnusedXObjects(context: PDFContext, pages: LivePage[]): void {
  for (const page of pages) {
    try {
      const resources = page.node.Resources();
      const xObjects = resources?.lookup(N("XObject"));
      if (!resources || !(xObjects instanceof PDFDict)) continue;

      const fonts = resources.lookup(N("Font"));
      const borrowsPageResources =
        fonts instanceof PDFDict &&
        fonts.values().some((value) => {
          const font = dictOf(context.lookup(value));
          return font?.get(N("Subtype")) === N("Type3") && !font.has(N("Resources"));
        });
      if (borrowsPageResources) continue;

      const contents = context.lookup(page.node.get(N("Contents")));
      const streams = contents instanceof PDFArray ? contents.asArray().map((item) => context.lookup(item)) : [contents];
      const used = new Set<PDFName>();
      const pending = contents ? [streams.map(streamText).join("\n")] : [];
      while (pending.length > 0) {
        for (const match of pending.pop()!.matchAll(/\/([^\s<>[\](){}/%]+)\s+Do\b/g)) {
          const name = PDFName.of(match[1]);
          if (used.has(name)) continue;
          used.add(name);
          const target = xObjects.lookup(name);
          const dict = dictOf(target);
          // A form without its own list draws from the page's.
          if (dict?.get(N("Subtype")) === N("Form") && !dict.has(N("Resources"))) pending.push(streamText(target));
        }
      }
      if (xObjects.keys().every((key) => used.has(key))) continue;

      const ownXObjects = context.obj({});
      for (const [key, value] of xObjects.entries()) if (used.has(key)) ownXObjects.set(key, value);
      const ownResources = resources.clone(context);
      ownResources.set(N("XObject"), ownXObjects);
      page.node.set(N("Resources"), ownResources);
    } catch {
      // Unreadable content: keeping an extra picture is better than breaking the page.
    }
  }
}

export interface ScrubOptions {
  /** Set by every tool whose output is missing pages of the input. */
  pagesRemoved?: boolean;
}

/**
 * pdf-lib writes every object it holds, including ones nothing points to any more, and copying a
 * page copies whatever that page links to. Without this step a "deleted" page, or the original of a
 * redacted one, stays in the saved file where any PDF inspector can read it.
 */
export function scrubDocument(doc: PDFDocument, options: ScrubOptions = {}): void {
  const { context } = doc;
  const pages = livePages(doc);
  const dead = collectDead(doc, pages);

  if (dead.size > 0) {
    pruneOutline(doc, dead);
    pruneStructure(doc, dead);
  }
  if (options.pagesRemoved) dropUnusedXObjects(context, pages);

  const reachable = markReachable(context, dead);
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) context.delete(ref);
  }
}
