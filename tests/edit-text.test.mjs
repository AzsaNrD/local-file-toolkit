import "./setup.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from "pdf-lib";
import { bytesOf, fileContains, visibleText } from "./helpers.mjs";
import { loadPdfForThumbnails } from "./thumbnails-node.mjs";

const { readPageRuns } = await import("../src/lib/pdf/edit/text-runs.ts");
const { blockText, findBlocks } = await import("../src/lib/pdf/edit/blocks.ts");
const { retype } = await import("../src/lib/pdf/edit/edits.ts");
const { applyPageEdits } = await import("../src/lib/pdf/edit/apply.ts");
const { typeset } = await import("../src/lib/pdf/edit/typeset.ts");
const { savePdfAsOutputFile } = await import("../src/lib/pdf/load.ts");

const fontDir = new URL("../public/edit-fonts/", import.meta.url);
const loadFont = async (name) => new Uint8Array(await readFile(new URL(`${name}.ttf`, fontDir)));
const fixture = async (name) => new Uint8Array(await readFile(new URL(`fixtures/${name}.pdf`, import.meta.url)));

async function open(bytes, pageNumber = 1) {
  const doc = await PDFDocument.load(bytes.slice());
  const page = await readPageRuns(doc, await loadPdfForThumbnails(bytes.slice()), pageNumber);
  return { doc, page, blocks: findBlocks(page), pageNumber };
}

/** `changes` maps the start of a block's text to its new text, or to a block edit. */
async function edit(bytes, changes, { pageNumber = 1, graphics = {}, objects = [] } = {}) {
  const { doc, page, blocks } = await open(bytes, pageNumber);
  const edits = {};
  for (const [start, change] of Object.entries(changes)) {
    const block = blocks.find((item) => blockText(item).startsWith(start));
    assert.ok(block, `no block starts with "${start}": ${blocks.map(blockText).join(" | ")}`);
    edits[block.id] =
      typeof change === "function"
        ? { dx: 0, dy: 0, text: { spans: retype(block.spans, change(blockText(block))), align: block.align } }
        : { dx: 0, dy: 0, ...change };
  }
  const report = await applyPageEdits(doc, doc.getPage(pageNumber - 1), page, blocks, { blocks: edits, graphics, objects }, loadFont);
  const output = await savePdfAsOutputFile(doc, "out.pdf");
  return { bytes: await bytesOf({ ok: true, output }), report };
}

const allText = async (bytes, page = 1) =>
  (await visibleText(bytes)).filter((item) => item.page === page).map((item) => item.text).join(" ").replace(/\s+/g, " ");

/** Where every single letter sits, so a run that was cut in two still compares. */
async function letters(bytes, pageNumber = 1) {
  const { page } = await open(bytes, pageNumber);
  assert.equal(page.locked, false);
  return page.runs.flatMap((run) =>
    run.glyphs
      .filter((glyph) => glyph.text.trim())
      .map((glyph) => ({
        text: glyph.text,
        x: run.matrix[4] + glyph.x * Math.cos(run.angle),
        y: run.matrix[5] + glyph.x * Math.sin(run.angle),
        size: run.size,
      })),
  );
}

async function assertOthersStay(before, after, gone) {
  const now = await letters(after);
  for (const letter of (await letters(before)).filter((item) => !gone(item))) {
    const match = now.find((item) => item.text === letter.text && Math.hypot(item.x - letter.x, item.y - letter.y) < 0.1);
    assert.ok(match, `"${letter.text}" at ${letter.x.toFixed(1)},${letter.y.toFixed(1)} moved`);
  }
}

async function picture(bytes, pageNumber) {
  const pdf = await loadPdfForThumbnails(bytes.slice());
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext("2d");
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  return Buffer.from(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

/** A page made of hand-written instructions. */
async function rawPage(content, { rotate, crop, prepare } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 300]);
  page.node.setFontDictionary(PDFName.of("F1"), font.ref);
  prepare?.(doc, page, font);
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream(content)));
  if (rotate) page.setRotation(degrees(rotate));
  if (crop) page.setCropBox(...crop);
  return new Uint8Array(await doc.save());
}

for (const name of ["word", "libreoffice"]) {
  test(`${name}: paragraphs, table cells and short lines come out as separate blocks`, async () => {
    const { blocks } = await open(await fixture(name));
    const texts = blocks.map(blockText);
    for (const text of ["Laporan Keuangan 2026", "Budi", "9000", "Sari", "7500", "Alamat: Jalan Melati 5", "Kota: Bandung"]) {
      assert.ok(texts.includes(text), `${text} in ${texts.join(" | ")}`);
    }
    const paragraph = blocks.find((block) => blockText(block).startsWith("Budi Santoso"));
    assert.equal(paragraph.lineCount, 3);
    assert.equal(paragraph.align, "justify");
    assert.match(blockText(paragraph), /cukup panjang supaya terbungkus/);
    assert.equal(paragraph.spans.find((span) => span.bold)?.text.trim(), "kata tebal");
    assert.equal(paragraph.spans.find((span) => span.italic)?.text.trim(), "kata miring");
  });

  test(`${name}: changing a number replaces it for good and moves nothing else`, async () => {
    const before = await fixture(name);
    const { bytes, report } = await edit(before, { 9000: () => "7000" });
    const text = await allText(bytes);
    assert.match(text, /Budi 7000 Sari 7500|7000/);
    assert.doesNotMatch(text, /9000/);
    assert.deepEqual(report.substituted, [], "every digit is on the page, so the PDF's own font is used");
    const cell = (await letters(before)).filter((item) => item.text === "9").at(-1);
    await assertOthersStay(before, bytes, (item) => Math.abs(item.y - cell.y) < 0.5 && item.x >= cell.x - 0.5);
  });

  test(`${name}: a longer paragraph wraps inside its own width and keeps its styling`, async () => {
    const before = await fixture(name);
    const { bytes, report } = await edit(before, {
      "Budi Santoso": (text) => text.replace("9.000.000", "12.500.000 per bulan"),
    });
    assert.doesNotMatch(await allText(bytes), /9\.000\.000/);
    assert.equal(fileContains(bytes, "9.000.000"), false);
    const { blocks } = await open(bytes);
    const paragraph = blocks.find((block) => blockText(block).startsWith("Budi Santoso"));
    assert.equal(paragraph.lineCount, 4);
    assert.ok(paragraph.left + paragraph.width < 526, "stays inside the right margin");
    assert.equal(paragraph.spans.find((span) => span.bold)?.text.trim(), "kata tebal");
    assert.equal(paragraph.spans.find((span) => span.color === "#c00000")?.text.trim(), "warna merah");
    assert.equal(report.overflow.length, 1, "the fourth line reaches the next paragraph");
  });

  test(`${name}: the page that was not edited looks exactly the same`, async () => {
    const before = await fixture(name);
    const { bytes } = await edit(before, { Laporan: () => "Judul baru" });
    assert.ok((await picture(before, 2)).equals(await picture(bytes, 2)));
  });
}

test("edge: text split into single letters is still one paragraph, and can be changed", async () => {
  const before = await fixture("edge");
  const { bytes, report } = await edit(before, {
    Laporan: (text) => text.replace("2026", "2062"),
    Paragraf: (text) => text.replace("office", "pasar"),
  });
  assert.deepEqual(report.substituted, []);
  const text = await allText(bytes);
  assert.match(text, /Laporan Keuangan 2062/);
  assert.match(text, /pasar/);
  assert.doesNotMatch(text, /office/);
});

test("letters the PDF's font lacks bring in the matching bundled font", async () => {
  const { bytes, report } = await edit(await fixture("word"), { "Kota: Bandung": () => "Kota: Żywiec Ω" });
  assert.equal(report.substituted.length, 1);
  assert.deepEqual(report.missing, []);
  // Two font files write this word, so a reader gets it in two pieces.
  assert.match((await allText(bytes)).replaceAll(" ", ""), /Kota:ŻywiecΩ/);
});

test("letters no font has are reported instead of failing", async () => {
  const { report } = await edit(await fixture("word"), { "Kota: Bandung": () => "Kota: 東京" });
  assert.deepEqual(report.missing, ["東", "京"]);
});

test("moving, resizing and recolouring keep the PDF's own letters", async () => {
  const before = await fixture("word");
  const { bytes } = await edit(before, { "Kota: Bandung": { dx: 100, dy: 40, scale: 1.5, color: "#0055cc" } });
  const { blocks } = await open(bytes);
  const [was] = (await open(before)).blocks.filter((block) => blockText(block) === "Kota: Bandung");
  const moved = blocks.find((block) => blockText(block) === "Kota: Bandung");
  assert.ok(Math.abs(moved.left - was.left - 100) < 0.1 && Math.abs(moved.top - was.top - 40) < 0.1);
  assert.ok(Math.abs(moved.width - was.width * 1.5) < 0.2);
  assert.equal(moved.spans[0].color, "#0055cc");
  assert.ok(moved.spans[0].source, "still the embedded font");
});

test("deleted text is gone from the file", async () => {
  const bytes = await rawPage("BT /F1 14 Tf 40 200 Td (Rahasia besar) Tj 0 -40 Td (Tetap ada) Tj ET");
  const { bytes: after } = await edit(bytes, { Rahasia: { removed: true } });
  assert.equal(fileContains(bytes, "Rahasia besar"), true);
  assert.equal(fileContains(after, "Rahasia"), false);
  assert.equal(await allText(after), "Tetap ada");
});

test("every way of showing text keeps what follows it in place", async () => {
  const bytes = await rawPage(
    `BT /F1 14 Tf 1.5 Tc 80 Tz 30 TL 40 250 Td (First) Tj [( one) -4000 (far) -200 (off)] TJ (Second row) ' 1 0.5 (Third row) " ( tail) Tj T* (Last) Tj ET`,
  );
  const { blocks } = await open(bytes);
  assert.deepEqual(blocks.map(blockText), ["First one", "far off", "Second row", "Third row tail", "Last"]);
  for (const text of ["First one", "far off", "Second row", "Third row tail"]) {
    const { bytes: after } = await edit(bytes, { [text]: { removed: true } });
    const left = (await open(after)).blocks;
    assert.deepEqual(left.map(blockText), blocks.map(blockText).filter((other) => other !== text));
    for (const block of left) {
      const was = blocks.find((other) => blockText(other) === blockText(block));
      assert.ok(Math.hypot(block.left - was.left, block.top - was.top) < 0.1, `${blockText(block)} moved`);
    }
  }
});

test("a form shared by two pages only changes on the edited page", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const form = doc.context.register(
    doc.context.stream("BT /F1 14 Tf 10 10 Td (Kop surat lama) Tj ET", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 300, 40],
      Matrix: [1, 0, 0, 1, 50, 200],
      Resources: { Font: { F1: font.ref } },
    }),
  );
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([400, 300]);
    page.node.setXObject(PDFName.of("Fm0"), form);
    page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream("q /Fm0 Do Q")));
  }
  const { bytes } = await edit(new Uint8Array(await doc.save()), { Kop: () => "Kop surat baru" });
  assert.equal(await allText(bytes, 1), "Kop surat baru");
  assert.equal(await allText(bytes, 2), "Kop surat lama");
});

test("hidden copies of the text for screen readers go too", async () => {
  const bytes = await rawPage(
    "/Span <</ActualText (Gaji rahasia) /MCID 0>> BDC BT /F1 14 Tf 40 200 Td (Gaji rahasia) Tj ET EMC",
    {
      prepare: (doc, page) => {
        const root = doc.context.obj({ Type: "StructTreeRoot" });
        const element = doc.context.obj({ Type: "StructElem", S: "P", Pg: page.ref, K: 0, ActualText: PDFString.of("Gaji rahasia") });
        root.set(PDFName.of("K"), doc.context.register(element));
        doc.catalog.set(PDFName.of("StructTreeRoot"), doc.context.register(root));
      },
    },
  );
  const { bytes: after } = await edit(bytes, { Gaji: () => "Gaji biasa" });
  assert.equal(fileContains(after, "rahasia"), false);
  assert.equal(await allText(after), "Gaji biasa");
  const { page } = await open(after);
  assert.equal(page.runs.find((run) => run.glyphs.length > 0 && run.glyphs[0].text === "G").mcid, 0, "the new text keeps the tag");
});

for (const rotate of [90, 180, 270]) {
  test(`text on a page turned ${rotate} degrees and cropped is edited in place`, async () => {
    // Written so it reads upright once the page is turned.
    const turn = { 90: "0 1 -1 0 200 60", 180: "-1 0 0 -1 300 150", 270: "0 -1 1 0 200 240" }[rotate];
    const bytes = await rawPage(`q BT /F1 14 Tf ${turn} Tm (Halo dunia) Tj ET`, { rotate, crop: [20, 30, 350, 250] });
    const [was] = (await open(bytes)).blocks;
    assert.equal(was.angle, 0);
    const { bytes: after } = await edit(bytes, { Halo: () => "Halo semua orang" }, {
      objects: [{ id: "a", kind: "rectangle", x: 10, y: 10, width: 20, height: 10, stroke: null, fill: "#ff0000", strokeWidth: 1 }],
    });
    const [now] = (await open(after)).blocks;
    assert.equal(blockText(now), "Halo semua orang");
    assert.ok(Math.abs(now.left - was.left) < 0.1 && Math.abs(now.top + now.baseline - was.top - was.baseline) < 0.1);
    const pdf = await loadPdfForThumbnails(after.slice());
    const width = Math.round((await pdf.getPage(1)).getViewport({ scale: 1 }).width);
    const pixels = await picture(after, 1);
    const at = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
    assert.deepEqual(at(20, 15), [255, 0, 0], "the rectangle is where the reader put it");
  });
}

test("a page left with open or extra graphics states still gets its additions in the right place", async () => {
  const bytes = await rawPage("Q q 2 0 0 2 0 0 cm BT /F1 10 Tf 20 100 Td (Besar) Tj ET");
  const { bytes: after } = await edit(bytes, { Besar: () => "Kecil" });
  const [now] = (await open(after)).blocks;
  assert.equal(blockText(now), "Kecil");
  assert.ok(Math.abs(now.left - 40) < 0.1 && Math.abs(now.top + now.baseline - 100) < 0.1);
});

test("invisible text over a scan is left alone", async () => {
  const { blocks } = await open(await rawPage("BT /F1 14 Tf 3 Tr 40 200 Td (hasil OCR) Tj ET"));
  assert.deepEqual(blocks, []);
});

test("typing in the middle keeps the styling around it", () => {
  const plain = { source: "f", bold: false, size: 11, rise: 0 };
  const bold = { ...plain, bold: true };
  const spans = [{ ...plain, text: "gaji " }, { ...bold, text: "sembilan juta" }, { ...plain, text: " rupiah" }];
  const show = (list) => list.map((span) => (span.bold ? `<b>${span.text}</b>` : span.text)).join("");
  assert.equal(show(retype(spans, "gaji sepuluh juta rupiah")), "gaji <b>sepuluh juta</b> rupiah");
  assert.equal(show(retype(spans, "gaji sembilan juta rupiah saja")), "gaji <b>sembilan juta</b> rupiah saja");
  assert.equal(show(retype(spans, "total gaji sembilan juta rupiah")), "total gaji <b>sembilan juta</b> rupiah");
  assert.equal(show(retype(spans, "gaji  rupiah")), "gaji  rupiah");
  assert.equal(retype(spans, "").length, 0);
});

test("lines break at spaces, fill out when justified, and cut a word that is too long", () => {
  const ink = {};
  const glyphs = (text) => [...text].map((letter) => ({ text: letter, width: letter === "\n" ? 0 : 10, ink }));
  const lines = (text, options) =>
    typeset(glyphs(text), { width: 100, align: "left", indent: 0, leading: 12, ...options }).map((line) => ({
      text: line.parts.flatMap((part) => part.glyphs.map((glyph) => glyph.text)).join(""),
      x: line.parts[0]?.x,
      extra: line.parts[0]?.spaceExtra,
      y: line.y,
    }));
  assert.deepEqual(lines("satu dua tiga").map((line) => line.text), ["satu dua", "tiga"]);
  assert.deepEqual(lines("satu\ndua").map((line) => [line.text, line.y]), [["satu", 0], ["dua", 12]]);
  assert.deepEqual(lines("satu dua tiga", { align: "justify" }).map((line) => line.extra), [20, 0]);
  assert.deepEqual(lines("satu", { align: "right" })[0].x, 60);
  assert.deepEqual(lines("satu", { align: "center" })[0].x, 30);
  assert.deepEqual(lines("abcdefghijklmno").map((line) => line.text), ["abcdefghij", "klmno"]);
  assert.deepEqual(lines("satu dua tiga", { indent: 30 }).map((line) => line.text), ["satu", "dua tiga"]);
});
