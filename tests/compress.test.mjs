import "./setup.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";

const { compressToTarget } = await import("../src/lib/pdf-compress.ts");
const { runProcess } = await import("../src/lib/server-convert.ts");
const { detectGhostscriptCapability } = await import("../src/lib/ghostscript.ts");
const ghostscript = await detectGhostscriptCapability();
const live = new AbortController().signal;

/** One page of noise, which compresses badly, so quality steps really change the size. */
async function noisyPdf() {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1600;
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(canvas.width, canvas.height);
  let seed = 1;
  for (let i = 0; i < pixels.data.length; i++) {
    seed = (seed * 16807) % 2147483647;
    pixels.data[i] = i % 4 === 3 ? 255 : seed & 255;
  }
  context.putImageData(pixels, 0, 0);
  const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
  const doc = await PDFDocument.create();
  doc.addPage([432, 576]).drawImage(await doc.embedJpg(await jpeg.arrayBuffer()), { x: 0, y: 0, width: 432, height: 576 });
  return doc.save();
}

test("compressing to a size", { skip: ghostscript.available ? false : "Ghostscript is not installed" }, async (t) => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "lft-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const input = path.join(workDir, "input.pdf");
  const bytes = await noisyPdf();
  await writeFile(input, bytes);

  await t.test("a reachable target is met without giving up more quality than needed", async () => {
    const target = Math.round(bytes.length * 0.4);
    const result = await compressToTarget(ghostscript.path, input, workDir, target, 60_000, live);
    assert.ok(result.size <= target, `${result.size} should be at most ${target}`);
    assert.ok(result.size > 5_000, "the picture is still there");
  });

  await t.test("an impossible target returns the smallest version", async () => {
    const result = await compressToTarget(ghostscript.path, input, workDir, 10, 60_000, live);
    assert.ok(result.size > 10 && result.size < bytes.length * 0.4);
  });
});

test("cancelling a request stops the process", async () => {
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 100);
  const outcome = await runProcess(process.execPath, ["-e", "setTimeout(()=>{}, 20000)"], 20_000, controller.signal);
  assert.equal(outcome.status, "timeout");
  assert.ok(Date.now() - started < 5_000);
});
