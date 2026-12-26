import "./setup.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const { ID } = await import("../src/lib/i18n-id.ts");
const { msg, setLanguage, translate, translateServerText } = await import("../src/lib/i18n.ts");
const { matchesQuery } = await import("../src/lib/categories.ts");
const { TOOLS } = await import("../src/lib/tools.ts");

const src = fileURLToPath(new URL("../src/", import.meta.url));
const sources = readdirSync(src, { recursive: true })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => /\.tsx?$/.test(name) && name !== "lib/i18n-id.ts")
  .map((name) => ({ name, text: readFileSync(src + name, "utf8") }));

const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();

/** English endings, such as "file{s}", that Indonesian has no use for. */
const ENDINGS = new Set(["{s}", "{s2}"]);

test("every sentence has an Indonesian text with the same values in it", () => {
  for (const [english, indonesian] of Object.entries(ID)) {
    assert.ok(indonesian.trim(), `no translation: ${english}`);
    assert.doesNotMatch(indonesian, /[\u2013\u2014]/, english);
    assert.deepEqual(
      placeholders(indonesian),
      placeholders(english).filter((name) => !ENDINGS.has(name)),
      english,
    );
    assert.equal(/[.:?]$|\.\.\.$/.exec(indonesian)?.[0], /[.:?]$|\.\.\.$/.exec(english)?.[0], english);
  }
});

test("the list holds no sentence the app no longer uses", () => {
  const used = new Set();
  for (const { name, text } of sources) {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest);
    const visit = (node) => {
      if (ts.isStringLiteralLike(node)) used.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  assert.deepEqual(Object.keys(ID).filter((sentence) => !used.has(sentence)), []);
});

/** The element whose content this string is, or nothing when it is compared, passed on or a setting. */
function shownIn(node) {
  let child = node;
  let parent = node.parent;
  while (ts.isConditionalExpression(parent) || ts.isParenthesizedExpression(parent) || ts.isBinaryExpression(parent)) {
    if (ts.isConditionalExpression(parent) && parent.condition === child) return null;
    if (ts.isBinaryExpression(parent) && ["===", "!==", "in"].includes(parent.operatorToken.getText())) return null;
    [child, parent] = [parent, parent.parent];
  }
  return ts.isJsxExpression(parent) && ts.isJsxElement(parent.parent) ? parent.parent : null;
}

test("no text on a page skips the translation", () => {
  const shown = new Set(["label", "hint", "title", "placeholder", "alt", "note", "aria-label", "aria-roledescription", "editLabel"]);
  /** Names that are the same in both languages. */
  const names = new Set(["Local File Toolkit"]);
  const missed = [];
  for (const { name, text } of sources.filter((source) => source.name.endsWith(".tsx"))) {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node) => {
      let found = null;
      if (ts.isJsxText(node)) found = node.text.replace(/&\w+;/g, "").trim();
      if (ts.isJsxAttribute(node) && shown.has(node.name.getText()) && node.initializer) {
        const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
        if (value && ts.isStringLiteralLike(value)) found = value.text;
      }
      // Words picked by a condition inside the page, such as {changed ? " (changed)" : ""}.
      if (ts.isStringLiteralLike(node) && ts.isJsxElement(shownIn(node) ?? node)) found = node.text;
      if (found && /[A-Za-z]{2}/.test(found) && !names.has(found)) missed.push(`${name}: ${found}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  assert.deepEqual(missed, []);
});

test("text follows the chosen language and fills in its values", () => {
  const files = { itemsCount: 3, s: "s" };
  assert.equal(translate("Merge {itemsCount} file{s}", files), "Merge 3 files");
  setLanguage("id");
  try {
    assert.equal(translate("Merge {itemsCount} file{s}", files), "Gabungkan 3 file");
    assert.equal(translate(msg("Pages")), "Halaman");
    assert.equal(translateServerText("Enter a password."), "Isi password.");
    assert.equal(translateServerText("Something the list does not have."), "Something the list does not have.");
  } finally {
    setLanguage("en");
  }
  // A brace the text explains, not one to fill in.
  assert.match(translate("The format needs a {n} placeholder."), /\{n\}/);
});

test("the search finds a tool by its name in either language", () => {
  const found = (query) => TOOLS.filter((tool) => matchesQuery(tool, query)).map((tool) => tool.slug);
  assert.ok(found("merge").includes("merge-pdf"));
  assert.ok(found("gabung").includes("merge-pdf"));
  assert.ok(found("tanda tangan").includes("sign-pdf"));
});
