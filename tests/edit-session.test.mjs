import "./setup.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { bytesOf, textDoc, visibleText } from "./helpers.mjs";

const { EditSession } = await import("../src/lib/pdf/edit/session.ts");
const { blockText } = await import("../src/lib/pdf/edit/blocks.ts");
const { countChanges, currentSpans, fitObject, moveObject, restyleBlock, retype } = await import("../src/lib/pdf/edit/edits.ts");

const fonts = new URL("../public/edit-fonts/", import.meta.url);
const loadFont = async (name) => new Uint8Array(await readFile(new URL(`${name}.ttf`, fonts)));
const fixture = async (name) =>
  new File([await readFile(new URL(`fixtures/${name}.pdf`, import.meta.url))], `${name}.pdf`, { type: "application/pdf" });

async function open(file) {
  const result = await EditSession.open(file, loadFont);
  assert.ok(result.ok, result.error?.message);
  return result.session;
}
const find = (view, start) => view.blocks.find((block) => blockText(block).startsWith(start));
const typed = (block, change) => ({
  dx: 0,
  dy: 0,
  text: { spans: retype(block.spans, change(blockText(block))), align: block.align },
});

for (const name of ["word", "libreoffice"]) {
  test(`${name}: edits made on pages read one by one land in the whole document`, async () => {
    const session = await open(await fixture(name));
    assert.equal(session.pageCount, 2);
    const [first, second] = [await session.view(1), await session.view(2)];
    const name1 = find(first, "Kota");
    const name2 = find(second, "Halaman kedua");
    const result = await session.save({
      1: { blocks: { [name1.id]: typed(name1, () => "Kota: Jakarta") }, graphics: {}, objects: [] },
      2: { blocks: { [name2.id]: typed(name2, (text) => text.replace("Budi Santoso", "Sari Dewi")) }, graphics: {}, objects: [] },
    });
    session.close();
    assert.equal(result.output.name, `${name}-edited.pdf`);
    const text = await visibleText(await bytesOf(result));
    const page = (number) => text.filter((item) => item.page === number).map((item) => item.text).join("").replaceAll(" ", "");
    assert.match(page(1), /Kota:Jakarta/);
    assert.doesNotMatch(page(1), /Kota:Bandung/);
    assert.match(page(2), /SariDewi/);
    assert.doesNotMatch(page(2), /BudiSantoso/);
  });
}

test("saving without a change is refused, and a page can be undone back to nothing", async () => {
  const session = await open(new File([await (await textDoc(["Satu", "Dua"])).save()], "a.pdf"));
  assert.equal((await session.save({ 1: { blocks: {}, graphics: {}, objects: [] } })).ok, false);
  assert.deepEqual(countChanges({ 1: { blocks: { a: { dx: 0, dy: 0 } }, graphics: {}, objects: [] } }), { changes: 0, pages: 0 });
  assert.deepEqual(countChanges({ 1: { blocks: { a: { dx: 3, dy: 0 } }, graphics: {}, objects: [] }, 2: { blocks: { b: { dx: 0, dy: 0, removed: true } }, graphics: {}, objects: [] } }), {
    changes: 2,
    pages: 2,
  });
  session.close();
});

test("a scan is recognised, a plain page is not", async () => {
  const doc = await textDoc(["Teks biasa", " "]);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 40;
  const picture = await doc.embedPng(await new Promise((resolve) => canvas.toBlob(async (blob) => resolve(await blob.arrayBuffer()))));
  doc.getPage(1).drawImage(picture, { x: 0, y: 0, width: 595, height: 842 });
  const session = await open(new File([await doc.save()], "a.pdf"));
  assert.equal((await session.view(1)).scanned, false);
  assert.equal((await session.view(2)).scanned, true);
  session.close();
});

test("size and colour alone keep the PDF's own letters; a new font does not", async () => {
  const session = await open(await fixture("word"));
  const block = find(await session.view(1), "Kota");
  const bigger = restyleBlock(block, { dx: 5, dy: 0 }, { size: 22 });
  assert.deepEqual({ ...bigger, color: undefined }, { dx: 5, dy: 0, scale: 2, color: undefined });
  const red = restyleBlock(block, bigger, { color: "#ff0000" });
  assert.equal(red.text, undefined);
  const bold = restyleBlock(block, red, { bold: true });
  assert.equal(bold.dx, 5);
  assert.deepEqual(
    bold.text.spans.map(({ text, bold: heavy, size, color, source }) => ({ text, heavy, size, color, source })),
    [{ text: "Kota: Bandung", heavy: true, size: 22, color: "#ff0000", source: null }],
  );
  const back = restyleBlock(block, bold, { family: "original" });
  assert.equal(back.text.spans[0].source, block.spans[0].source);
  assert.equal(currentSpans(block, back)[0].bold, false);
  session.close();
});

test("objects move and resize as a whole", () => {
  const line = { kind: "line", id: "a", x1: 10, y1: 40, x2: 30, y2: 20, stroke: "#000000", strokeWidth: 1 };
  assert.deepEqual(moveObject(line, 5, -5), { ...line, x1: 15, y1: 35, x2: 35, y2: 15 });
  const image = { kind: "image", id: "b", x: 0, y: 0, width: 100, height: 50 };
  const from = { x: 0, y: 0, width: 100, height: 50 };
  assert.deepEqual(fitObject(image, { ...from, width: 200, height: 999 }, from), { ...image, width: 200, height: 100 });
  const ink = { kind: "ink", id: "c", points: [[0, 0], [10, 20]], stroke: "#000000", strokeWidth: 1 };
  const bounds = { x: 0, y: 0, width: 10, height: 20 };
  assert.deepEqual(fitObject(ink, { x: 0, y: 0, width: 20, height: 40 }, bounds).points, [[0, 0], [20, 40]]);
});
