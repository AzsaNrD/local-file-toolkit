// Lets `node --test` load the app's own TypeScript: Node strips the types, and this resolves the
// "@/" alias and extensionless imports the way the bundler does. Needs Node 22.18 or newer.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const src = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    // The browser build of pdf.js needs a web worker, so its loader is swapped for the Node build.
    if (/^\.\.?\/thumbnails$/.test(specifier)) return next(new URL("./thumbnails-node.mjs", import.meta.url).href, context);
    const base = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), src)
      : specifier.startsWith(".") && context.parentURL?.startsWith(src.href)
        ? new URL(specifier, context.parentURL)
        : null;
    if (base) {
      const file = new URL(`${base.href}.ts`);
      if (existsSync(fileURLToPath(file))) return next(file.href, context);
    }
    // Bundlers accept this path; Node wants the extension.
    if (specifier === "next/server") return next("next/server.js", context);
    return next(specifier, context);
  },
});

const { createCanvas } = await import("@napi-rs/canvas");

/** Enough of the DOM for the code that draws pages: a canvas that can export itself. */
globalThis.document ??= {
  createElement(tag) {
    if (tag !== "canvas") throw new Error(`No <${tag}> in tests`);
    const canvas = createCanvas(1, 1);
    canvas.toBlob = (callback, type = "image/png", quality = 0.92) => {
      const bytes = type === "image/jpeg" ? canvas.toBuffer(type, Math.round(quality * 100)) : canvas.toBuffer("image/png");
      callback(new Blob([bytes], { type }));
    };
    return canvas;
  },
};
