import "./setup.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees } from "pdf-lib";
import { bytesOf, fileContains } from "./helpers.mjs";
import { loadPdfForThumbnails } from "./thumbnails-node.mjs";

const { EditSession } = await import("../src/lib/pdf/edit/session.ts");
const { countChanges, fitGraphic, graphicBox } = await import("../src/lib/pdf/edit/edits.ts");

const fontDir = new URL("../public/edit-fonts/", import.meta.url);
const loadFont = async (name) => new Uint8Array(await readFile(new URL(`${name}.ttf`, fontDir)));
const N = PDFName.of.bind(PDFName);

/** Two by two pixels, so any resampling or mirroring shows. */
const PIXELS = Uint8Array.from([255, 0, 0, 0, 160, 0, 0, 0, 255, 200, 120, 0]);
const SCALE = 2;

/** A page of 300 by 200 points drawn by `content`, with everything the tests draw by name. */
async function draw(content, { rotate = 0, parts = {}, size = [300, 200] } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage(size);
  const { context } = doc;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const image = (extra = {}) =>
    context.register(
      context.stream(PIXELS, { Type: "XObject", Subtype: "Image", Width: 2, Height: 2, ColorSpace: "DeviceRGB", BitsPerComponent: 8, ...extra }),
    );
  const mask = context.register(
    context.stream("1 g 0 0 25 200 re f", {
      Type: "XObject", Subtype: "Form", BBox: [0, 0, 300, 200], Group: { S: "Transparency", CS: "DeviceGray" },
    }),
  );
  const resources = {
    Font: { F1: font.ref },
    XObject: { Im1: image(), Im2: image() },
    ExtGState: { Half: { ca: 0.5, CA: 0.5 }, Masked: { SMask: { S: "Luminosity", G: mask } }, Plain: { SMask: "None" } },
    Pattern: {
      P1: {
        PatternType: 2,
        Shading: {
          ShadingType: 2, ColorSpace: "DeviceRGB", Coords: [50, 0, 110, 0], Extend: [true, true],
          Function: { FunctionType: 2, Domain: [0, 1], C0: [1, 0, 0], C1: [0, 0, 1], N: 1 },
        },
      },
    },
    Shading: {
      Sh1: {
        ShadingType: 2, ColorSpace: "DeviceRGB", Coords: [0, 0, 1, 0],
        Function: { FunctionType: 2, Domain: [0, 1], C0: [1, 1, 0], C1: [0, 0.5, 0.5], N: 1 },
      },
    },
  };
  for (const [name, { stream, bbox, matrix }] of Object.entries(parts)) {
    resources.XObject[name] = context.register(
      context.stream(stream, {
        Type: "XObject", Subtype: "Form", BBox: bbox, ...(matrix ? { Matrix: matrix } : {}), Resources: { ...resources, XObject: { ...resources.XObject } },
      }),
    );
  }
  page.node.set(N("Resources"), context.obj(resources));
  page.node.set(N("Contents"), context.register(context.stream(content)));
  if (rotate) page.setRotation(degrees(rotate));
  return new Uint8Array(await doc.save());
}

async function open(bytes) {
  const result = await EditSession.open(new File([bytes], "in.pdf", { type: "application/pdf" }), loadFont);
  assert.ok(result.ok, result.error?.message);
  return result.session;
}

/** Changes graphics by position in the list and gives the saved file back. */
async function change(bytes, edits, pageNumber = 1) {
  const session = await open(bytes);
  const { graphics } = await session.view(pageNumber);
  const byId = Object.fromEntries(Object.entries(edits).map(([at, edit]) => [graphics[at].id, { dx: 0, dy: 0, ...edit }]));
  const saved = await bytesOf(await session.save({ [pageNumber]: { blocks: {}, graphics: byId, objects: [] } }));
  session.close();
  return { bytes: saved, graphics };
}

async function pixels(bytes, pageNumber = 1) {
  const pdf = await loadPdfForThumbnails(bytes.slice());
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext("2d");
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  await pdf.loadingTask.destroy();
  return data;
}

async function assertLooksLike(actual, expected, message, pageNumber = 1) {
  const [a, b] = await Promise.all([pixels(actual, pageNumber), pixels(expected, pageNumber)]);
  assert.equal(a.length, b.length);
  let different = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24) different++;
  }
  assert.ok(different <= 12, `${message ?? "looks different"}: ${different} pixels differ`);
}

const boxOf = ({ x, y, width, height }) => [x, y, width, height].map(Math.round);
const kinds = (graphics) => graphics.map((graphic) => graphic.kind);

/** The data of every picture in the file, byte for byte. */
async function pictureData(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .filter(([, object]) => object instanceof PDFRawStream && object.dict.get(N("Subtype")) === N("Image"))
    .map(([, object]) => Buffer.from(object.contents).toString("hex"))
    .sort();
}

const picture = (x, y) => `q 60 0 0 40 ${x} ${y} cm /Im1 Do Q`;
const words = "BT /F1 14 Tf 0 0.4 0 rg 30 110 Td (Hello there) Tj ET";

test("a picture moves and grows in place, under the same text, with its data untouched", async () => {
  const source = await draw(`${picture(20, 100)} ${words}`);
  const { bytes, graphics } = await change(source, { 0: { dx: 30, dy: 25 } });
  assert.deepEqual(kinds(graphics), ["picture"]);
  assert.deepEqual(boxOf(graphics[0]), [20, 60, 60, 40]);
  await assertLooksLike(bytes, await draw(`${picture(50, 75)} ${words}`));
  assert.deepEqual(await pictureData(bytes), await pictureData(source));

  const { bytes: grown } = await change(source, { 0: { dx: 10, dy: 0, scale: 2 } });
  await assertLooksLike(grown, await draw(`q 120 0 0 80 30 60 cm /Im1 Do Q ${words}`));
});

test("a rotated page and an inline picture work the same way", async () => {
  const inline = "q 60 0 0 40 20 100 cm BI /W 2 /H 2 /BPC 8 /CS /G ID \x10\x60\xa0\xd0 EI Q";
  const source = await draw(`${inline} ${words}`, { rotate: 90 });
  const { bytes, graphics } = await change(source, { 0: { dx: 30, dy: 10 } });
  assert.deepEqual(boxOf(graphics[0]), [100, 20, 40, 60]);
  await assertLooksLike(bytes, await draw(`${inline.replace("20 100 cm", "30 130 cm")} ${words}`, { rotate: 90 }));
});

test("a cropped picture keeps its crop, and what shares the crop stays put", async () => {
  const rest = "0 0 1 rg 25 105 10 10 re f";
  const cropped = (x, y, after) => `q 0.5 w ${x} ${y} 30 30 re W n q 60 0 0 40 ${x - 10} ${y - 5} cm /Im1 Do Q ${after} Q`;
  const source = await draw(`1 0 0 RG 2 w ${cropped(20, 100, rest)} 200 20 m 280 20 l S`);
  const { bytes, graphics } = await change(source, { 0: { dx: 100, dy: 30 } });
  assert.deepEqual(boxOf(graphics[0]), [20, 70, 30, 30]);
  await assertLooksLike(
    bytes,
    await draw(`1 0 0 RG 2 w ${cropped(120, 70, "")} q 20 100 30 30 re W n ${rest} Q 200 20 m 280 20 l S`),
  );
});

test("strokes that touch are one drawing, with colours, gradients and masks going along", async () => {
  const house = (x, y) =>
    `q 1 0 0 1 ${x} ${y} cm 0.8 0.2 0 rg 0 0 60 30 re f 3 w 0 0 0.6 RG 0 30 m 30 50 l 60 30 l S 1 g 10 5 10 10 re f Q`;
  const { bytes, graphics } = await change(await draw(`${house(50, 100)} ${words}`), { 0: { dx: 120, dy: 40 } });
  assert.deepEqual(kinds(graphics), ["drawing"]);
  await assertLooksLike(bytes, await draw(`${house(170, 60)} ${words}`));

  const gradient = await draw("/Pattern cs /P1 scn 50 100 60 40 re f 200 100 60 40 re f");
  const moved = await change(gradient, { 0: { dx: 0, dy: 50 } });
  await assertLooksLike(moved.bytes, await draw("/Pattern cs /P1 scn 50 50 60 40 re f 200 100 60 40 re f"));
  const sideways = await change(gradient, { 0: { dx: 80, dy: 0 } });
  const colors = await pixels(sideways.bytes);
  const at = (x, y) => [...colors.slice((y * SCALE * 300 * SCALE + x * SCALE) * 4, (y * SCALE * 300 * SCALE + x * SCALE) * 4 + 3)];
  assert.ok(at(132, 80)[0] > 220 && at(188, 80)[2] > 220, "the gradient still runs from red to blue across the shape");

  const shaded = (x, y) => `q ${x} ${y} 50 30 re W n 50 0 0 30 ${x} ${y} cm /Sh1 sh Q`;
  const { bytes: shadedBytes, graphics: shadings } = await change(await draw(shaded(20, 20)), { 0: { dx: 60, dy: -90 } });
  assert.deepEqual(boxOf(shadings[0]), [20, 150, 50, 30]);
  await assertLooksLike(shadedBytes, await draw(shaded(80, 110)));

  const masked = (x) => `q 1 0 0 1 ${x} 0 cm /Masked gs 0.2 0.2 0.8 rg 10 50 40 40 re f Q`;
  const { bytes: maskedBytes } = await change(await draw(masked(0)), { 0: { dx: 100, dy: 0 } });
  await assertLooksLike(maskedBytes, await draw(masked(100)));
});

test("a clip with a hole goes along, however large it is", async () => {
  const ring = (x, y) => `q 1 0 0 1 ${x} ${y} cm -400 -400 900 900 re 10 10 40 20 re W* n 60 0 0 40 0 0 cm /Im1 Do Q`;
  const { bytes } = await change(await draw(ring(20, 100)), { 0: { dx: 120, dy: 60 } });
  await assertLooksLike(bytes, await draw(ring(140, 40)));
});

test("a path that is also a clip still clips what follows after it moved or went", async () => {
  const after = "q 300 0 0 60 0 0 cm /Im1 Do Q";
  const source = await draw(`q 1 0 0 rg 20 20 60 60 re W f ${after} Q`);
  const { bytes } = await change(source, { 0: { dx: 100, dy: 0 } });
  await assertLooksLike(bytes, await draw(`1 0 0 rg 120 20 60 60 re f 20 20 60 60 re W n ${after}`));
  const { bytes: without } = await change(source, { 0: { removed: true } });
  await assertLooksLike(without, await draw(`20 20 60 60 re W n ${after}`));
});

test("a drawing kept as a form moves as one, and a page kept as a form still opens up", async () => {
  const parts = {
    Logo: { stream: "0.9 0.5 0 rg 0 0 40 40 re f 0 0 0 RG 10 10 m 100 100 l S", bbox: [0, 0, 60, 60], matrix: [0.5, 0, 0, 0.5, 0, 0] },
    Sheet: { stream: `${picture(20, 100)} ${words}`, bbox: [10, 90, 200, 150] },
  };
  const logo = (x, y) => `q 2 0 0 2 ${x} ${y} cm /Logo Do Q`;
  const { bytes, graphics } = await change(await draw(logo(20, 20), { parts }), { 0: { dx: 150, dy: -50 } });
  assert.equal(graphics.length, 1);
  await assertLooksLike(bytes, await draw(logo(170, 70), { parts }));

  // The new place is outside the form's own frame.
  const sheet = await change(await draw("/Sheet Do 1 0 0 rg 5 5 10 10 re f", { parts }), { 0: { dx: 20, dy: 80 } });
  assert.deepEqual(kinds(sheet.graphics), ["picture", "drawing"]);
  await assertLooksLike(sheet.bytes, await draw(`${picture(40, 20)} ${words} 1 0 0 rg 5 5 10 10 re f`));
});

test("a deleted picture leaves the file, unless the page draws it once more", async () => {
  const doc = await PDFDocument.load(await draw(`${picture(20, 100)} q 60 0 0 40 150 100 cm /Im2 Do Q`));
  const secret = doc.context.enumerateIndirectObjects().find(([, object]) => object.dict?.get(N("Subtype")) === N("Image"))[1];
  secret.dict.set(N("Marker"), N("SecretPicture"));
  const source = new Uint8Array(await doc.save());
  assert.ok(fileContains(source, "SecretPicture"));
  const { bytes } = await change(source, { 0: { removed: true } });
  assert.equal(fileContains(bytes, "SecretPicture"), false);
  await assertLooksLike(bytes, await draw("q 60 0 0 40 150 100 cm /Im2 Do Q"));

  const twice = await change(await draw(`${picture(20, 100)} ${picture(150, 20)}`), { 0: { removed: true } });
  await assertLooksLike(twice.bytes, await draw(picture(150, 20)));
});

test("strips of one picture are one item; backgrounds and hidden shapes are none", async () => {
  const strips = "q 60 0 0 20 20 100 cm /Im1 Do Q q 60 0 0 20 20 80 cm /Im2 Do Q";
  const session = await open(await draw(`0.9 g 0 0 300 200 re f 1 g 100 20 50 50 re f 0 g 25 85 20 20 re f ${strips} 0 G 200 50 m 280 50 l S`));
  const { graphics } = await session.view(1);
  assert.deepEqual(kinds(graphics), ["picture", "line"]);
  assert.deepEqual(boxOf(graphics[0]), [20, 80, 60, 40]);
  session.close();
});

test("a frame goes with its picture, and a shadow with its shape", async () => {
  const framed = `${picture(20, 100)} 0 0 1 RG 3 w 19 99 62 42 re S`;
  const shadowed = "q /Half gs 64 0 0 44 150 96 cm /Im2 Do Q 1 0 0 rg 150 100 60 40 re f";
  const session = await open(await draw(`${framed} ${shadowed}`));
  const { graphics } = await session.view(1);
  assert.deepEqual(kinds(graphics), ["picture", "picture"]);
  assert.deepEqual(boxOf(graphics[0]), [18, 58, 65, 45]);
  session.close();
});

test("a page with a saved state too many or too few still moves the right thing", async () => {
  for (const [before, after] of [["q q 0.5 0 0 0.5 0 0 cm Q", ""], ["", "Q Q"]]) {
    const body = (x) => `${before} q 10 10 250 180 re W n ${picture(x, 100)} Q ${after}`;
    const { bytes } = await change(await draw(body(20)), { 0: { dx: 90, dy: 0 } });
    await assertLooksLike(bytes, await draw(body(110)));
  }
});

test("lifting every item of real files and putting it back changes nothing on the page", async () => {
  for (const name of ["word", "libreoffice", "edge"]) {
    const bytes = new Uint8Array(await readFile(new URL(`fixtures/${name}.pdf`, import.meta.url)));
    const session = await open(bytes);
    const { graphics } = await session.view(1);
    session.close();
    const { bytes: same } = await change(bytes, Object.fromEntries(graphics.map((_, at) => [at, { dx: 1e-7, dy: 0 }])));
    if (graphics.length > 0) await assertLooksLike(same, bytes, name);
  }
});

test("resizing keeps the shape and never reaches zero", () => {
  const graphic = { x: 10, y: 20, width: 100, height: 50 };
  const edit = fitGraphic(graphic, { dx: 5, dy: 5 }, { x: 0, y: 0, width: 200, height: 100 });
  assert.deepEqual(graphicBox(graphic, edit), { x: 0, y: 0, width: 200, height: 100 });
  assert.ok(graphicBox(graphic, fitGraphic(graphic, edit, { x: 0, y: 0, width: 0, height: 0 })).width >= 4);
  assert.deepEqual(countChanges({ 1: { blocks: {}, graphics: { a: { dx: 1, dy: 0 }, b: { dx: 0, dy: 0 } }, objects: [] } }), { changes: 1, pages: 1 });
});
