import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { asFile, bytesOf, textDoc, visibleText } from "./helpers.mjs";

const { bookletSides, chooseSheet, countSides, layOutForPrint } = await import("../src/lib/pdf/print-layout.ts");

const names = (count) => Array.from({ length: count }, (_, index) => `P${index + 1}`);
const GRID = { mode: "grid", perSheet: 4, paper: "a4", frame: true };

test("booklet order folds into reading order", () => {
  assert.deepEqual(bookletSides(8), [[7, 0], [1, 6], [5, 2], [3, 4]]);
  assert.deepEqual(bookletSides(5), [[null, 0], [1, null], [null, 2], [3, 4]]);
  assert.deepEqual(bookletSides(1), [[null, 0], [null, null]]);
});

test("the sheet turns to suit the pages", () => {
  assert.ok(chooseSheet(2, "a4", 595, 842).width > 800, "two portrait pages sit side by side");
  assert.ok(chooseSheet(2, "a4", 842, 595).width < 600, "two landscape pages stack");
  assert.ok(chooseSheet(4, "a4", 595, 842).width < 600);
});

test("four pages per sheet read left to right, top to bottom", async () => {
  const input = await asFile(await textDoc(names(5)));
  const found = await visibleText(await bytesOf(await layOutForPrint(input, GRID)));
  assert.equal(found.at(-1).page, 2);
  assert.equal(countSides(5, GRID), 2);
  const [one, two, three, four] = ["P1", "P2", "P3", "P4"].map((name) => found.find((item) => item.text === name));
  assert.ok(one.x < two.x && Math.abs(one.y - two.y) < 1, "first row");
  assert.ok(three.x < four.x && three.y > one.y, "second row");
});

test("booklet pages land on the right side of the right sheet", async () => {
  const input = await asFile(await textDoc(names(4)));
  const options = { mode: "booklet", paper: "a4", frame: false };
  const found = await visibleText(await bytesOf(await layOutForPrint(input, options)));
  const where = Object.fromEntries(found.map((item) => [item.text, [item.page, item.x < item.width / 2 ? "left" : "right"]]));
  assert.deepEqual(where, { P4: [1, "left"], P1: [1, "right"], P2: [2, "left"], P3: [2, "right"] });
});

test("rotated, cropped and blank pages come out upright and inside their cell", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const rotation of [90, 180, 270]) {
    const page = doc.addPage([595, 842]);
    page.setCropBox(100, 100, 300, 400);
    page.setRotation(degrees(rotation));
    page.drawText(`R${rotation}`, { x: 250, y: 300, size: 20, font, rotate: degrees(rotation) });
  }
  doc.addPage([595, 842]);
  const found = await visibleText(await bytesOf(await layOutForPrint(await asFile(doc), GRID)));
  assert.deepEqual(found.map((item) => item.text), ["R90", "R180", "R270"]);
  for (const item of found) {
    assert.equal(Math.abs(item.angle), 0, `${item.text} is upright`);
    assert.ok(item.x > 0 && item.x < item.width && item.y > 0 && item.y < item.height);
  }
});

test("filled form answers are printed", async () => {
  const doc = await textDoc(["Form"]);
  const field = doc.getForm().createTextField("name");
  field.setText("Budi");
  field.addToPage(doc.getPage(0), { x: 50, y: 500, width: 200, height: 30 });
  const found = await visibleText(await bytesOf(await layOutForPrint(await asFile(doc), GRID)));
  assert.ok(found.some((item) => item.text === "Budi"));
});
