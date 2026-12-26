import type { PDFPage } from "pdf-lib";

/** Shared by every tool that draws on a page: watermark, page numbers, signature, print layout. */

export type PageAnchorPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center-left"
  | "center"
  | "center-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

const MARGIN_PT = 36;

export function hexToRgbUnit(hex: string): { r: number; g: number; b: number } {
  const value = parseInt(hex.replace("#", ""), 16);
  return {
    r: ((value >> 16) & 255) / 255,
    g: ((value >> 8) & 255) / 255,
    b: (value & 255) / 255,
  };
}

export interface DisplayFrame {
  /** Size of the page as a reader sees it, after cropping and rotation. */
  width: number;
  height: number;
  /** Clockwise turn the viewer applies: 0, 90, 180, or 270. */
  rotation: number;
  /** The visible box in the page's own coordinates. */
  box: { x: number; y: number; width: number; height: number };
  /** Maps a point on the displayed page (origin bottom-left, y up) to the page's own coordinates. */
  toPage: (u: number, v: number) => { x: number; y: number };
}

/**
 * Drawing happens in the page's stored coordinates, but people place things on the page they see.
 * The two differ on a rotated page (common for scans) and on a cropped one, whose visible area does
 * not start at 0,0.
 */
export function displayFrame(page: PDFPage): DisplayFrame {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  // Viewers ignore a crop box that misses the page entirely.
  const box =
    right > left && top > bottom ? { x: left, y: bottom, width: right - left, height: top - bottom } : media;

  const rotation = (Math.round((((page.getRotation().angle % 360) + 360) % 360) / 90) % 4) * 90;
  const sideways = rotation % 180 !== 0;

  return {
    width: sideways ? box.height : box.width,
    height: sideways ? box.width : box.height,
    rotation,
    box,
    toPage(u, v) {
      switch (rotation) {
        case 90:
          return { x: box.x + box.width - v, y: box.y + u };
        case 180:
          return { x: box.x + box.width - u, y: box.y + box.height - v };
        case 270:
          return { x: box.x + v, y: box.y + box.height - u };
        default:
          return { x: box.x + u, y: box.y + v };
      }
    },
  };
}

export interface Placement {
  x: number;
  y: number;
  /** Counter-clockwise, in the page's own coordinates, for pdf-lib's `rotate`. */
  rotate: number;
}

/**
 * Where to draw content so its middle lands on a displayed point. pdf-lib turns content about its
 * lower-left corner, so this steps back from the middle to that corner.
 */
export function placeCentered(
  frame: DisplayFrame,
  centerU: number,
  centerV: number,
  width: number,
  height: number,
  angleDegrees = 0,
): Placement {
  const rotate = angleDegrees + frame.rotation;
  const radians = (rotate * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const center = frame.toPage(centerU, centerV);
  return {
    x: center.x - ((width / 2) * cos - (height / 2) * sin),
    y: center.y - ((width / 2) * sin + (height / 2) * cos),
    rotate,
  };
}

/** Places content at one of the 9 anchors, keeping its turned outline inside the page margin. */
export function placeAtAnchor(
  frame: DisplayFrame,
  position: PageAnchorPosition,
  width: number,
  height: number,
  angleDegrees = 0,
): Placement {
  const radians = (angleDegrees * Math.PI) / 180;
  const outlineWidth = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
  const outlineHeight = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
  const [v, h] = position === "center" ? ["center", "center"] : position.split("-");

  // Content too big for the margins is centered on that axis, so it overflows evenly.
  const along = (side: string, low: string, high: string, page: number, outline: number) => {
    if (outline > page - 2 * MARGIN_PT) return page / 2;
    if (side === low) return MARGIN_PT + outline / 2;
    if (side === high) return page - MARGIN_PT - outline / 2;
    return page / 2;
  };
  return placeCentered(
    frame,
    along(h, "left", "right", frame.width, outlineWidth),
    along(v, "bottom", "top", frame.height, outlineHeight),
    width,
    height,
    angleDegrees,
  );
}
