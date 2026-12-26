import { fontFileNames, type EditFamily, type FontFace as Face } from "./fonts";

const registered = new Set<string>();

/**
 * Makes the bundled fonts usable on the page itself, for the box people type in, and returns the
 * `font-family` to use. The browser looks through the parts of the alphabet in order.
 */
export function cssFontFamily(face: Face): string {
  const names = fontFileNames(face);
  for (const name of names) {
    if (registered.has(name)) continue;
    registered.add(name);
    const font = new FontFace(`edit-${name}`, `url(/edit-fonts/${name}.ttf)`);
    document.fonts.add(font);
  }
  const generic = { arimo: "sans-serif", carlito: "sans-serif", tinos: "serif", caladea: "serif", cousine: "monospace" };
  return [...names.map((name) => `"edit-${name}"`), generic[face.family]].join(", ");
}

/** Height above and below the baseline in ems, which decides where a browser puts the first line. */
export const CSS_METRICS: Record<EditFamily, { ascent: number; descent: number }> = {
  arimo: { ascent: 0.905, descent: 0.212 },
  tinos: { ascent: 0.891, descent: 0.216 },
  cousine: { ascent: 0.833, descent: 0.3 },
  carlito: { ascent: 0.952, descent: 0.269 },
  caladea: { ascent: 0.9, descent: 0.25 },
};
