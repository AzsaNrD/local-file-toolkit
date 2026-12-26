import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import { asFile, bytesOf, inkBounds, visibleText } from "./helpers.mjs";

const { addPageNumbers } = await import("../src/lib/pdf/page-numbers.ts");
const { addWatermark } = await import("../src/lib/pdf/watermark.ts");
const { cropPdf } = await import("../src/lib/pdf/crop.ts");
const { signPdf } = await import("../src/lib/pdf/sign.ts");

const NUMBERS = { position: "bottom-center", fontSize: 12, color: "#000000", format: "Page {n}", startAt: 1, skipFirstPage: false };
const MARK = { mode: "text", text: "CONFIDENTIAL", fontSize: 48, color: "#ff0000", position: "center", opacity: 1, rotationDegrees: 45 };

async function blank(rotation = 0, crop) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.setRotation(degrees(rotation));
  if (crop) page.setCropBox(...crop);
  return asFile(doc);
}

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual.toFixed(1)} should be near ${expected}`);

const PAGES = [
  ["upright", 0],
  ["rotated 90", 90],
  ["rotated 180", 180],
  ["rotated 270", 270],
  ["cropped", 0, [100, 120, 300, 500]],
  ["cropped and rotated", 90, [100, 120, 300, 500]],
];

for (const [name, rotation, crop] of PAGES) {
  test(`page numbers are upright at the bottom centre: ${name}`, async () => {
    const [found] = await visibleText(await bytesOf(await addPageNumbers(await blank(rotation, crop), NUMBERS)));
    assert.equal(found.text, "Page 1");
    assert.equal(Math.abs(found.angle), 0);
    near(found.middleX, found.width / 2, 1, "middle x");
    near(found.y, found.height - 36, 2, "baseline");
  });

  test(`a slanted watermark is centred: ${name}`, async () => {
    const [found] = await visibleText(await bytesOf(await addWatermark(await blank(rotation, crop), MARK)));
    assert.equal(found.angle, 45);
    // The baseline runs below the visual middle of the letters by half their height.
    near(found.middleX, found.width / 2, 16, "middle x");
    near(found.middleY, found.height / 2, 16, "middle y");
  });

  test(`a signature lands where it was placed: ${name}`, async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 20;
    canvas.getContext("2d").fillRect(0, 0, 40, 20);
    const png = await new Promise((resolve) => canvas.toBlob(resolve));
    const input = await blank(rotation, crop);
    const signed = await signPdf(input, {
      imageBytes: await png.arrayBuffer(),
      imageMimeType: "image/png",
      target: { kind: "all" },
      centerX: 0.7,
      centerY: 0.25,
      widthFraction: 0.2,
    });
    const ink = await inkBounds(await bytesOf(signed));
    near((ink.left + ink.right) / 2 / ink.width, 0.7, 0.01, "centre x");
    near((ink.top + ink.bottom) / 2 / ink.height, 0.25, 0.01, "centre y");
    near((ink.right - ink.left) / ink.width, 0.2, 0.01, "width");
  });
}

test("page numbers survive a crop made by the crop tool", async () => {
  const cropped = await bytesOf(await cropPdf(await blank(), { top: 100, right: 100, bottom: 100, left: 100 }));
  const [found] = await visibleText(await bytesOf(await addPageNumbers(new File([cropped], "c.pdf"), NUMBERS)));
  near(found.middleX, 395 / 2, 1, "middle x");
  near(found.y, 642 - 36, 2, "baseline");
});

for (const text of ["RAHASIA ✓", "机密", "سري"]) {
  test(`a watermark outside Western letters is drawn as a picture: ${text}`, async () => {
    const options = { ...MARK, text, rotationDegrees: 0 };
    const ink = await inkBounds(await bytesOf(await addWatermark(await blank(), options)));
    assert.ok(ink.right > ink.left, "something is drawn");
    near((ink.left + ink.right) / 2, 595 / 2, 12, "centre x");
    near((ink.top + ink.bottom) / 2, 842 / 2, 16, "centre y");
  });
}
