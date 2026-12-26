import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { errors, fromLoadError, toAppError } = await import("../src/lib/errors.ts");
const { downloadAsZip } = await import("../src/lib/download.ts");
const { loadPdf } = await import("../src/lib/pdf/load.ts");
const { TOOLS } = await import("../src/lib/tools.ts");

const named = (name, message) => Object.assign(new Error(message), { name });

test("a file the browser cannot hold is not called damaged", () => {
  const full = new RangeError("Array buffer allocation failed");
  assert.equal(toAppError(full).message, errors.outOfMemory().message);
  assert.equal(fromLoadError(full).message, errors.outOfMemory().message);
  assert.equal(fromLoadError(new DOMException("The requested file could not be read", "NotReadableError")).message, errors.unreadable().message);
});

test("other failures keep their own message", () => {
  assert.equal(fromLoadError(named("PasswordException", "No password given")).code, "ENCRYPTED_PDF");
  assert.equal(fromLoadError(new RangeError("Maximum call stack size exceeded")).code, "CORRUPT_FILE");
  assert.equal(fromLoadError(new Error("anything else")).code, "CORRUPT_FILE");
});

test("a damaged PDF is still reported as damaged", async () => {
  const loaded = await loadPdf(new TextEncoder().encode("%PDF-1.7 nothing here").buffer);
  assert.equal(loaded.error.code, "CORRUPT_FILE");
});

test("a ZIP past 4 GB is refused instead of written broken", async () => {
  const huge = { size: 2_500_000_000, arrayBuffer: () => assert.fail("must not read the files") };
  await assert.rejects(downloadAsZip([{ name: "a", blob: huge }, { name: "b", blob: huge }], "x.zip"), { code: "INVALID_INPUT" });
});

test("every tool says from which size it warns", () => {
  for (const tool of TOOLS) assert.ok(tool.largeFileMB > 0, tool.slug);
});
