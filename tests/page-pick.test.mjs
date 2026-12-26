import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { asFile, bytesOf, textDoc, visibleText } from "./helpers.mjs";

const { formatPageRange, otherPages, parsePageRange } = await import("../src/lib/parse-page-range.ts");
const { splitPdf } = await import("../src/lib/pdf/split.ts");

test("the pages that are not marked are found, whatever the order of the marks", () => {
  assert.deepEqual(otherPages([4, 2], 6), [1, 3, 5, 6]);
  assert.deepEqual(otherPages([], 3), [1, 2, 3]);
  assert.deepEqual(otherPages([1, 2, 3], 3), []);
});

test("deleting marked pages while splitting gives the rest in order", async () => {
  const input = await asFile(await textDoc(["One", "Two", "Three", "Four", "Five"]));
  const kept = otherPages([4, 2], 5);
  const result = await splitPdf(input, { mode: "range", range: kept, rangeLabel: formatPageRange(kept) });
  assert.equal(result.outputs[0].name, "input-pages-1,3,5.pdf");
  assert.deepEqual((await visibleText(await bytesOf(result))).map((item) => item.text), ["One", "Three", "Five"]);
});

test("many scattered pages still give a file name that can be saved", async () => {
  const input = await asFile(await textDoc(Array.from({ length: 80 }, (_, i) => `Page ${i + 1}`)));
  const { pages } = parsePageRange(Array.from({ length: 40 }, (_, i) => i * 2 + 1).join(","), 80);
  const result = await splitPdf(input, { mode: "range", range: pages, rangeLabel: formatPageRange(pages) });
  assert.equal(result.outputs[0].name, "input-40-pages.pdf");
});
