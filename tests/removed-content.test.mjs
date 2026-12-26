import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { addLink, asFile, bytesOf, fileContains, textDoc, visibleText } from "./helpers.mjs";

const { removePages } = await import("../src/lib/pdf/remove-pages.ts");
const { replacePages } = await import("../src/lib/pdf/replace-pages.ts");
const { splitPdf } = await import("../src/lib/pdf/split.ts");
const { redactPdf } = await import("../src/lib/pdf/redact.ts");
const { mergePdfs } = await import("../src/lib/pdf/merge.ts");
const { EMPTY_PROPERTIES, writePdfProperties } = await import("../src/lib/pdf/metadata.ts");
const { fillPdfForm } = await import("../src/lib/pdf/form.ts");

const GONE = "SALARY9000";
const range = (pages) => ({ mode: "range", range: pages, rangeLabel: pages.join(",") });

async function linkedDoc() {
  const doc = await textDoc(["Contents", GONE, "Last page"]);
  const [first, second] = doc.getPages();
  addLink(doc, first, second);
  return doc;
}

test("the search helper finds text that is really in a file", async () => {
  assert.equal(fileContains(await (await linkedDoc()).save(), GONE), true);
});

test("deleting a page removes its text, even when another page links to it", async () => {
  const out = await bytesOf(await removePages(await asFile(await linkedDoc()), [2]));
  assert.equal(fileContains(out, GONE), false);
  assert.deepEqual((await visibleText(out)).map((item) => item.text), ["Contents", "Last page"]);
});

test("replacing a page removes its text", async () => {
  const insert = await asFile(await textDoc(["Inserted"]), "insert.pdf");
  const out = await bytesOf(await replacePages(await asFile(await linkedDoc()), insert, [2]));
  assert.equal(fileContains(out, GONE), false);
  assert.deepEqual((await visibleText(out)).map((item) => item.text), ["Contents", "Inserted", "Last page"]);
});

test("a split part holds only its own pages", async () => {
  const out = await bytesOf(await splitPdf(await asFile(await linkedDoc()), range([1])));
  assert.equal(fileContains(out, GONE), false);
});

test("redacting a page removes the covered text and keeps the other pages searchable", async () => {
  const boxes = { 2: [{ x: 0, y: 0.1, w: 1, h: 0.1 }] };
  const out = await bytesOf(await redactPdf(await asFile(await linkedDoc()), boxes, { dpi: 72 }));
  assert.equal(fileContains(out, GONE), false);
  assert.deepEqual((await visibleText(out)).map((item) => item.text), ["Contents", "Last page"]);
});

test("links between kept pages still work after a split and a merge", async () => {
  const input = await asFile(await linkedDoc());
  for (const result of [await splitPdf(input, range([1, 2])), await mergePdfs([input, input])]) {
    const doc = await PDFDocument.load(await bytesOf(result));
    const [first, second] = doc.getPages();
    const link = first.node.Annots().lookup(0);
    assert.equal(link.lookup(PDFName.of("Dest")).get(0), second.ref);
  }
});

test("removing the XMP block and clearing properties leaves no old values", async () => {
  const doc = await textDoc(["Page"]);
  doc.setAuthor("OLDAUTHOR1");
  const xmp = doc.context.stream("<x:xmpmeta>OLDAUTHOR2</x:xmpmeta>", { Type: "Metadata", Subtype: "XML" });
  doc.catalog.set(PDFName.of("Metadata"), doc.context.register(xmp));
  const out = await bytesOf(
    await writePdfProperties(await asFile(doc), EMPTY_PROPERTIES, { removeDates: true, removeXmp: true }),
  );
  assert.equal(fileContains(out, "OLDAUTHOR1"), false);
  assert.equal(fileContains(out, "OLDAUTHOR2"), false);
});

test("bookmarks to a deleted page go with it, others stay linked", async () => {
  const doc = await textDoc(["One", GONE, "Three"]);
  const { context, catalog } = doc;
  const pages = doc.getPages();
  const refs = pages.map(() => context.nextRef());
  const root = context.nextRef();
  pages.forEach((page, index) => {
    const item = { Title: PDFString.of(index === 1 ? "TITLEGONE" : `Kept ${index}`), Parent: root, Dest: [page.ref, "Fit"] };
    if (index > 0) item.Prev = refs[index - 1];
    if (index < 2) item.Next = refs[index + 1];
    context.assign(refs[index], context.obj(item));
  });
  context.assign(root, context.obj({ Type: "Outlines", First: refs[0], Last: refs[2], Count: 3 }));
  catalog.set(PDFName.of("Outlines"), root);

  const out = await bytesOf(await removePages(await asFile(doc), [2]));
  assert.equal(fileContains(out, "TITLEGONE"), false);
  const outline = (await PDFDocument.load(out)).catalog.lookup(PDFName.of("Outlines"));
  assert.equal(outline.lookup(PDFName.of("Count")).asNumber(), 2);
  const first = outline.lookup(PDFName.of("First"));
  assert.equal(first.lookup(PDFName.of("Title")).decodeText(), "Kept 0");
  assert.equal(first.lookup(PDFName.of("Next")).lookup(PDFName.of("Title")).decodeText(), "Kept 2");
});

test("form fields shown only on a deleted page go with it", async () => {
  const doc = await textDoc(["One", "Two"]);
  const form = doc.getForm();
  const [first, second] = doc.getPages();
  for (const [name, value, page] of [["stays", "KEPTVALUE", first], ["goes", "GONEVALUE", second]]) {
    const field = form.createTextField(name);
    field.setText(value);
    field.addToPage(page, { x: 50, y: 500, width: 200, height: 30 });
  }
  const out = await bytesOf(await removePages(await asFile(doc), [2]));
  assert.equal(fileContains(out, "GONEVALUE"), false);
  const kept = (await PDFDocument.load(out)).getForm();
  assert.deepEqual(kept.getFields().map((field) => field.getName()), ["stays"]);
  assert.equal(kept.getTextField("stays").getText(), "KEPTVALUE");
});

test("a picture used only on a deleted page is dropped from a shared resource list", async () => {
  const doc = await textDoc(["One", "Two"]);
  const { context } = doc;
  const picture = (bytes) =>
    context.register(context.stream(bytes, { Type: "XObject", Subtype: "Form", BBox: [0, 0, 10, 10] }));
  const font = context.register(context.obj({ Type: "Font", Subtype: "Type1", BaseFont: StandardFonts.Helvetica }));
  const shared = context.register(
    context.obj({ Font: { F1: font }, XObject: { Keep: picture("% PICTUREKEPT"), Drop: picture("% PICTUREGONE") } }),
  );
  doc.getPages().forEach((page, index) => {
    page.node.set(PDFName.of("Resources"), shared);
    page.node.set(PDFName.of("Contents"), context.register(context.stream(`q /${index ? "Drop" : "Keep"} Do Q`)));
  });
  const out = await bytesOf(await removePages(await asFile(doc), [2]));
  assert.equal(fileContains(out, "PICTUREKEPT"), true);
  assert.equal(fileContains(out, "PICTUREGONE"), false);
});

test("screen reader tags of a deleted page go with it", async () => {
  const doc = await textDoc(["One", "Two"]);
  const { context, catalog } = doc;
  const root = context.nextRef();
  const tags = doc.getPages().map((page, index) =>
    context.register(
      context.obj({ Type: "StructElem", S: "P", P: root, Pg: page.ref, K: 0, ActualText: PDFString.of(index ? "TAGGONE" : "TAGKEPT") }),
    ),
  );
  context.assign(root, context.obj({ Type: "StructTreeRoot", K: tags }));
  catalog.set(PDFName.of("StructTreeRoot"), root);
  const out = await bytesOf(await removePages(await asFile(doc), [2]));
  assert.equal(fileContains(out, "TAGGONE"), false);
  assert.equal(fileContains(out, "TAGKEPT"), true);
});

test("a filled form keeps its values, and an unwritable one is explained", async () => {
  const doc = await textDoc(["Form"]);
  const field = doc.getForm().createTextField("name");
  field.addToPage(doc.getPage(0), { x: 50, y: 500, width: 200, height: 30 });
  const input = await asFile(doc);
  for (const flatten of [false, true]) {
    const out = await bytesOf(await fillPdfForm(input, { name: "Budi" }, { flatten }));
    assert.ok((await visibleText(out)).some((item) => item.text === "Budi") || !flatten);
    if (!flatten) assert.equal((await PDFDocument.load(out)).getForm().getTextField("name").getText(), "Budi");
  }
  const refused = await fillPdfForm(input, { name: "机密" }, { flatten: false });
  assert.equal(refused.ok, false);
  assert.match(refused.error.message, /"name"/);
});
