import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { asFile, bytesOf, fileContains, inkBounds, textDoc } from "./helpers.mjs";

const { findText } = await import("../src/lib/pdf/find-text.ts");
const { redactPdf } = await import("../src/lib/pdf/redact.ts");

async function find(input, query) {
  const result = await findText(input, query);
  assert.equal(result.ok, true);
  return result.matches;
}

test("finds a phrase in any letter case and across a line break", async () => {
  const doc = await textDoc([]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText("Paid to Budi\nSantoso today", { x: 50, y: 700, size: 14, font, lineHeight: 18 });
  doc.addPage([595, 842]).drawText("BUDI SANTOSO again", { x: 50, y: 700, size: 14, font });
  const { matchCount, boxes } = await find(await asFile(doc), "budi  santoso");
  assert.equal(matchCount, 2);
  assert.equal(boxes[1].length, 2, "one box per line");
  assert.equal(boxes[2].length, 1);
});

test("special characters are searched as typed, and a miss is a miss", async () => {
  const input = await asFile(await textDoc(["Total (IDR) 1.500"]));
  assert.equal((await find(input, "(IDR)")).matchCount, 1);
  assert.equal((await find(input, "1x500")).matchCount, 0);
  assert.equal((await find(input, "1.500")).matchCount, 1);
});

test("pages without any text are reported", async () => {
  const doc = await textDoc(["Text", "x"]);
  doc.addPage([595, 842]);
  assert.deepEqual((await find(await asFile(doc), "Text")).pagesWithoutText, [3]);
});

for (const [name, rotation, crop] of [
  ["upright", 0],
  ["rotated 90", 90],
  ["rotated 270 and cropped", 270, [20, 500, 500, 300]],
]) {
  test(`a found word is covered completely: ${name}`, async () => {
    // Only the searched word is black, so any ink left outside its box shows up as uncovered.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    const before = "Employee salary: ";
    page.drawText(`${before}Wjgy9000`, { x: 50, y: 700, size: 20, font });
    page.setRotation(degrees(rotation));
    if (crop) page.setCropBox(...crop);
    const input = await asFile(doc);
    const { boxes } = await find(input, "Wjgy9000");
    const [box] = boxes[1];

    const alone = await PDFDocument.create();
    const lonePage = alone.addPage([595, 842]);
    lonePage.drawText("Wjgy9000", {
      x: 50 + font.widthOfTextAtSize(before, 20),
      y: 700,
      size: 20,
      font: await alone.embedFont(StandardFonts.Helvetica),
    });
    lonePage.setRotation(degrees(rotation));
    if (crop) lonePage.setCropBox(...crop);
    const ink = await inkBounds(await alone.save());

    assert.ok(box.x * ink.width <= ink.left + 0.5, "left edge");
    assert.ok((box.x + box.w) * ink.width >= ink.right - 0.5, "right edge");
    assert.ok(box.y * ink.height <= ink.top + 0.5, "top edge");
    assert.ok((box.y + box.h) * ink.height >= ink.bottom - 0.5, "bottom edge");

    const out = await bytesOf(await redactPdf(input, boxes, { dpi: 72 }));
    assert.equal(fileContains(out, "Wjgy9000"), false);
  });
}
