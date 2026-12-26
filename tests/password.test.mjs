import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";

const { POST } = await import("../src/app/api/convert/pdf-password/route.ts");
const { detectGhostscriptCapability } = await import("../src/lib/ghostscript.ts");
const ghostscript = await detectGhostscriptCapability();
const N = PDFName.of.bind(PDFName);

async function send(bytes, action) {
  const form = new FormData();
  form.set("file", new File([bytes], "in.pdf", { type: "application/pdf" }));
  form.set("action", action);
  form.set("password", "abc 123");
  const response = await POST(new Request("http://localhost/api/convert/pdf-password", { method: "POST", body: form }));
  assert.equal(response.status, 200, response.ok ? "" : await response.text());
  return new Uint8Array(await response.arrayBuffer());
}

/** Soft colours with a little grain: the kind of picture Ghostscript likes to turn into a JPEG. */
function photo(type) {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 300;
  const context = canvas.getContext("2d");
  const image = context.createImageData(400, 300);
  let seed = 1;
  const grain = () => (seed = (seed * 16807) % 2147483647) % 17;
  for (let i = 0; i < image.data.length; i += 4) {
    const [x, y] = [(i / 4) % 400, Math.floor(i / 1600)];
    image.data.set([100 + 60 * Math.sin(x / 30) + grain(), 100 + 50 * Math.cos(y / 23) + grain(), 60 + x / 4 + grain(), 255], i);
  }
  context.putImageData(image, 0, 0);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob.arrayBuffer()), type, 0.9));
}

/** The samples of a picture of three bytes per pixel. Each row may be stored as the difference with its neighbours. */
function samples(object) {
  const data = Buffer.from(decodePDFRawStream(object).decode());
  const stride = object.dict.lookup(N("Width")).asNumber() * 3;
  const height = object.dict.lookup(N("Height")).asNumber();
  if (data.length === stride * height) return data;
  assert.equal(data.length, (stride + 1) * height);
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const kind = data[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const left = x >= 3 ? out[at - 3] : 0;
      const up = y > 0 ? out[at - stride] : 0;
      const corner = x >= 3 && y > 0 ? out[at - stride - 3] : 0;
      const [dLeft, dUp, dCorner] = [left, up, corner].map((value) => Math.abs(left + up - corner - value));
      const paeth = dLeft <= dUp && dLeft <= dCorner ? left : dUp <= dCorner ? up : corner;
      out[at] = data[y * (stride + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][kind];
    }
  }
  return out;
}

async function pictures(bytes) {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter((object) => object instanceof PDFRawStream && object.dict.get(N("Subtype")) === N("Image"))
    .map((object) => {
      const filter = String(object.dict.lookup(N("Filter")));
      return { filter, data: filter.includes("DCT") ? Buffer.from(object.contents) : samples(object) };
    })
    .sort((a, b) => a.filter.localeCompare(b.filter));
}

test("adding and removing a password leaves every picture as it was", { skip: ghostscript.available ? false : "Ghostscript is not installed" }, async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  page.drawImage(await doc.embedPng(await photo("image/png")), { x: 0, y: 0, width: 100, height: 75 });
  page.drawImage(await doc.embedJpg(await photo("image/jpeg")), { x: 200, y: 0, width: 100, height: 75 });
  const source = await doc.save();

  const locked = await send(source, "protect");
  await assert.rejects(PDFDocument.load(locked), /encrypted/i);
  const [before, after] = [await pictures(source), await pictures(await send(locked, "unlock"))];
  assert.deepEqual(after.map(({ filter }) => filter), before.map(({ filter }) => filter));
  before.forEach(({ filter, data }, at) => assert.ok(data.equals(after[at].data), `${filter} picture changed`));
});
