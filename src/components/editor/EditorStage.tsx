"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProgressBar } from "@/components/ProgressBar";
import type { PdfEditor, EditorTool } from "@/hooks/usePdfEditor";
import { arrowHead, type FrameBox } from "@/lib/pdf/edit/apply";
import { blockText, type TextBlock } from "@/lib/pdf/edit/blocks";
import { CSS_METRICS, cssFontFamily } from "@/lib/pdf/edit/css-fonts";
import {
  SMALLEST,
  currentSpans,
  fitGraphic,
  fitObject,
  graphicBox,
  mainStyle,
  objectBounds,
  wrapBox,
  type PageObject,
  type Rect,
} from "@/lib/pdf/edit/edits";
import type { Graphic } from "@/lib/pdf/edit/graphics";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

type Handle = "nw" | "ne" | "sw" | "se" | "e" | "start" | "end";

interface Drag {
  id: string;
  handle: Handle | null;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  /** Let go: shown until the page is drawn with the change. */
  done: boolean;
}

interface Sketch {
  tool: EditorTool;
  points: [number, number][];
}

/** A pointer that moved less than this was meant as a click. */
const CLICK_SLACK = 3;
const DEFAULT_SHAPE = { width: 120, height: 60 };

const KIND_LABELS: Record<PageObject["kind"], Msg> = {
  text: msg("Text box"),
  image: msg("Picture"),
  rectangle: msg("Rectangle"),
  ellipse: msg("Ellipse"),
  highlight: msg("Highlight"),
  line: msg("Line"),
  arrow: msg("Arrow"),
  ink: msg("Drawing"),
};

const GRAPHIC_LABELS: Record<Graphic["kind"], Msg> = {
  picture: msg("Picture on the page"),
  drawing: msg("Drawing on the page"),
  line: msg("Line on the page"),
};

function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
}

/** The dragged corner sets the size, the opposite one stays, and the shape is kept. */
function scaledBox(from: Rect, handle: Handle, dx: number, dy: number): Rect {
  const wide = from.width >= from.height;
  const outward = wide ? (handle === "ne" || handle === "se" ? dx : -dx) : handle === "sw" || handle === "se" ? dy : -dy;
  const longest = wide ? from.width : from.height;
  const scale = Math.max(Math.min(1, SMALLEST / longest), (longest + outward) / longest);
  const [width, height] = [from.width * scale, from.height * scale];
  return {
    x: handle === "nw" || handle === "sw" ? from.x + from.width - width : from.x,
    y: handle === "nw" || handle === "ne" ? from.y + from.height - height : from.y,
    width,
    height,
  };
}

function handlesFor(object: PageObject): Handle[] {
  switch (object.kind) {
    case "text":
      return ["e"];
    case "image":
    case "ink":
      return ["se"];
    case "line":
    case "arrow":
      return ["start", "end"];
    default:
      return ["nw", "ne", "sw", "se"];
  }
}

function resized(object: PageObject, handle: Handle, dx: number, dy: number): PageObject {
  if (object.kind === "line" || object.kind === "arrow") {
    return handle === "start"
      ? { ...object, x1: object.x1 + dx, y1: object.y1 + dy }
      : { ...object, x2: object.x2 + dx, y2: object.y2 + dy };
  }
  const from = objectBounds(object);
  const to: Rect = { ...from };
  if (handle === "nw" || handle === "sw") {
    const step = Math.min(dx, from.width - SMALLEST);
    to.x += step;
    to.width -= step;
  } else {
    to.width = Math.max(SMALLEST, from.width + dx);
  }
  if (handle === "nw" || handle === "ne") {
    const step = Math.min(dy, from.height - SMALLEST);
    to.y += step;
    to.height -= step;
  } else if (handle !== "e") {
    to.height = Math.max(SMALLEST, from.height + dy);
  }
  return fitObject(object, to, from);
}

/** The page being edited: the drawn page, an outline for everything on it, and the box to type in. */
export function EditorStage({ editor, scale, locked }: { editor: PdfEditor; scale: number; locked: boolean }) {
  const t = useT();
  const { view, shown, report, tool, look, edits, selected, draft } = editor;
  const stage = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);

  if (!view) {
    return (
      <div className="mx-auto flex aspect-[3/4] w-full max-w-xl items-center justify-center bg-paper px-6">
        <p role="status" className={editor.failed ? "text-sm text-paper-foreground" : "font-mono text-sm text-paper-foreground"}>
          {editor.failed ? t("This page could not be shown.") : t("Loading the page...")}
        </p>
      </div>
    );
  }

  const width = view.width * scale;
  const height = view.height * scale;
  const pointAt = (event: { clientX: number; clientY: number }): [number, number] => {
    const box = stage.current!.getBoundingClientRect();
    return [
      Math.min(view.width, Math.max(0, (event.clientX - box.left) / scale)),
      Math.min(view.height, Math.max(0, (event.clientY - box.top) / scale)),
    ];
  };

  const activeDrag = drag && (!drag.done || !editor.settled) ? drag : null;
  const picking = tool === "select" && !locked;

  function finishSketch(done: Sketch) {
    const [first] = done.points;
    const last = done.points[done.points.length - 1];
    const id = crypto.randomUUID();
    const clicked = Math.hypot(last[0] - first[0], last[1] - first[1]) * scale < CLICK_SLACK && done.points.length < 4;
    switch (done.tool) {
      case "text": {
        const x = Math.min(first[0], last[0]);
        const room = view!.width - x - 12;
        editor.startTextBox(
          x,
          Math.min(first[1], last[1]) - (clicked ? look.size * 0.6 : 0),
          clicked ? Math.max(60, Math.min(260, room)) : Math.max(40, Math.abs(last[0] - first[0])),
        );
        return;
      }
      case "ink":
        editor.addObject({ kind: "ink", id, points: done.points, stroke: look.stroke, strokeWidth: look.strokeWidth }, true);
        return;
      case "line":
      case "arrow": {
        const [x2, y2] = clicked ? [first[0] + DEFAULT_SHAPE.width, first[1]] : last;
        editor.addObject({ kind: done.tool, id, x1: first[0], y1: first[1], x2, y2, stroke: look.stroke, strokeWidth: look.strokeWidth });
        return;
      }
      case "rectangle":
      case "ellipse":
      case "highlight": {
        const marker = done.tool === "highlight";
        if (marker && clicked) return;
        const box = clicked
          ? { x: first[0], y: first[1], ...DEFAULT_SHAPE }
          : {
              x: Math.min(first[0], last[0]),
              y: Math.min(first[1], last[1]),
              width: Math.max(SMALLEST, Math.abs(last[0] - first[0])),
              height: Math.max(SMALLEST, Math.abs(last[1] - first[1])),
            };
        editor.addObject(
          {
            kind: done.tool,
            id,
            ...box,
            stroke: marker ? null : look.stroke,
            fill: marker ? look.highlight : look.fill,
            strokeWidth: look.strokeWidth,
          },
          marker,
        );
      }
    }
  }

  /** Without a mouse, Enter puts the new object in the middle and the arrow keys take it from there. */
  function placeInMiddle() {
    if (!view || tool === "ink") return;
    const [x, y] = [view.width / 2 - 60, view.height / 2 - 30];
    const size = tool === "highlight" ? { x: 120, y: 16 } : null;
    finishSketch({ tool, points: size ? [[x, y], [x + size.x, y + size.y]] : [[x, y]] });
  }

  function startDrag(event: React.PointerEvent, id: string, handle: Handle | null) {
    if (!picking || event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id, handle, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, done: false });
  }

  const dragProps = {
    onPointerMove(event: React.PointerEvent) {
      setDrag((current) =>
        current && !current.done
          ? { ...current, dx: (event.clientX - current.startX) / scale, dy: (event.clientY - current.startY) / scale }
          : current,
      );
    },
    onPointerUp() {
      if (!drag || drag.done) return;
      if (Math.hypot(drag.dx, drag.dy) * scale < CLICK_SLACK || !selected) {
        setDrag(null);
        return;
      }
      setDrag({ ...drag, done: true });
      if (!drag.handle) editor.move(drag.dx, drag.dy);
      else if (selected.kind === "object") {
        const { handle, dx, dy } = drag;
        editor.editObject(selected.object.id, (object) => resized(object, handle, dx, dy));
      } else if (selected.kind === "graphic") {
        const { graphic } = selected;
        const { handle, dx, dy } = drag;
        editor.editGraphic(graphic.id, (edit) => fitGraphic(graphic, edit, scaledBox(graphicBox(graphic, edit), handle, dx, dy)));
      } else {
        const { block } = selected;
        const along = drag.dx * Math.cos(block.angle) + drag.dy * Math.sin(block.angle);
        const now = report?.boxes[block.id]?.width ?? block.width;
        editor.editBlock(block.id, (edit) => ({
          dx: edit.dx,
          dy: edit.dy,
          text: {
            spans: currentSpans(block, edit),
            align: edit.text?.align ?? block.align,
            width: Math.max(2 * mainStyle(block.spans).size, now + along),
          },
        }));
      }
    },
    onPointerCancel: () => setDrag(null),
  };

  function handleBoxKey(event: React.KeyboardEvent, retypable: boolean) {
    if (event.target !== event.currentTarget) return;
    const step = event.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (arrows[event.key]) editor.move(...arrows[event.key], "nudge");
    else if (event.key === "Enter" || event.key === "F2") {
      if (retypable) editor.startTyping();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      editor.remove();
      stage.current?.focus({ preventScroll: true });
    } else if (event.key === "Escape") {
      editor.select(null);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
      editor.duplicate();
    } else return;
    event.preventDefault();
  }

  const draftId = draft && (draft.target.kind === "block" ? draft.target.block.id : draft.target.object.id);
  const items: { key: string; kind: "block" | "graphic" | "object"; box: FrameBox; label: string; retypable: boolean; handles: Handle[]; backdrop?: boolean }[] = [
    ...view.blocks
      .filter((block) => !edits?.blocks[block.id]?.removed)
      .map((block) => ({
        key: block.id,
        kind: "block" as const,
        box: report?.boxes[block.id] ?? block,
        label: t("Text: {words}", { words: shorten(blockText({ spans: currentSpans(block, edits?.blocks[block.id]) })) }),
        retypable: block.retypable,
        handles: (block.retypable ? ["e"] : []) as Handle[],
      })),
    ...(edits?.objects ?? []).map((object) => {
      const bounds = objectBounds(object, report?.boxes[object.id]?.height);
      return {
        key: object.id,
        kind: "object" as const,
        box: { angle: 0, left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height },
        label: object.kind === "text" ? t("Text box: {words}", { words: shorten(blockText(object)) }) : t(KIND_LABELS[object.kind]),
        retypable: object.kind === "text",
        handles: handlesFor(object),
      };
    }),
    // Large ones first, so a small one on top of a large one can still be reached.
    ...view.graphics
      .filter((graphic) => !edits?.graphics[graphic.id]?.removed)
      .sort((a, b) => b.width * b.height - a.width * a.height)
      .map((graphic) => ({
        key: graphic.id,
        kind: "graphic" as const,
        box: report?.boxes[graphic.id] ?? { angle: 0, left: graphic.x, top: graphic.y, width: graphic.width, height: graphic.height },
        label: t(GRAPHIC_LABELS[graphic.kind]),
        retypable: false,
        handles: (graphic.kind === "line" ? [] : ["nw", "ne", "sw", "se"]) as Handle[],
        backdrop: graphic.backdrop,
      })),
  ];
  const selectedId = selected
    ? selected.kind === "block"
      ? selected.block.id
      : selected.kind === "graphic"
        ? selected.graphic.id
        : selected.object.id
    : null;

  return (
    <div
      ref={stage}
      role="group"
      tabIndex={-1}
      aria-label={t("Page {page}", { page: view.number })}
      style={{ width, height }}
      className={`relative mx-auto shrink-0 select-none bg-paper focus:outline-none ${picking ? "" : "touch-none"} ${
        tool === "select" ? "" : tool === "text" ? "cursor-text" : "cursor-crosshair"
      }`}
      // A leftover text selection would make the browser drag that text and cancel the stroke.
      onDragStart={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (locked || event.button !== 0) return;
        if (tool === "select") {
          editor.select(null);
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        setSketch({ tool, points: [pointAt(event)] });
      }}
      onPointerMove={(event) => {
        if (!sketch) return;
        const point = pointAt(event);
        const last = sketch.points[sketch.points.length - 1];
        if (sketch.tool !== "ink") setSketch({ ...sketch, points: [sketch.points[0], point] });
        else if (Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.8) {
          setSketch({ ...sketch, points: [...sketch.points, point] });
        }
      }}
      onPointerUp={() => {
        if (sketch) finishSketch(sketch);
        setSketch(null);
      }}
      onPointerCancel={() => setSketch(null)}
    >
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- local data URL from a canvas
        <img src={shown.url} alt="" draggable={false} className="pointer-events-none block h-full w-full select-none" />
      ) : (
        <p role="status" className="p-6 font-mono text-sm text-paper-foreground">{t("Loading the page...")}</p>
      )}

      {!locked && tool !== "select" && tool !== "ink" && (
        <button
          type="button"
          className="sr-only rounded-md bg-surface px-3 py-2 text-sm text-foreground focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-20 focus-ring"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={placeInMiddle}
        >
          {t("Place it in the middle of the page")}
        </button>
      )}

      {items.map(({ key, kind, box, label, retypable, handles, backdrop }) => {
        if (key === draftId) return null;
        const active = key === selectedId;
        const moving = activeDrag?.id === key ? activeDrag : null;
        const moved = moving && !moving.handle;
        return (
          <div
            key={key}
            className="pointer-events-none absolute left-0 top-0"
            style={{
              transform: `${moved ? `translate(${moving.dx * scale}px, ${moving.dy * scale}px) ` : ""}rotate(${box.angle}rad)`,
              transformOrigin: "0 0",
              // Text on top of a picture stays within reach, also while the picture is selected.
              zIndex: kind === "graphic" ? (moved ? 10 : active ? 2 : 1) : active ? 10 : 3,
            }}
          >
            <div
              role="button"
              aria-label={label}
              aria-pressed={active}
              aria-roledescription={retypable ? t("text you can edit") : undefined}
              tabIndex={picking ? 0 : -1}
              data-item={key}
              style={{
                left: box.left * scale - 3,
                top: box.top * scale - 2,
                width: Math.max(12, box.width * scale + 6),
                height: Math.max(12, box.height * scale + 4),
              }}
              className={`absolute rounded-sm border focus:outline-none ${
                picking ? `pointer-events-auto ${active ? "cursor-move touch-none" : "cursor-pointer"}` : ""
              } ${
                active
                  ? "border-[#0e7490] bg-[#0e7490]/5 focus-visible:ring-2 focus-visible:ring-[#0e7490]"
                  : "border-transparent hover:border-dashed hover:border-[#0e7490] focus-visible:border-[#0e7490]"
              }`}
              onFocus={() => {
                if (picking && !active) editor.select({ kind, id: key });
              }}
              onPointerDown={(event) => {
                if (!picking || event.button !== 0) return;
                event.currentTarget.focus({ preventScroll: true });
                editor.select({ kind, id: key });
                // What fills the page is easily grabbed by accident, so it only moves once it is selected.
                if (backdrop && !active) event.stopPropagation();
                else startDrag(event, key, null);
              }}
              {...dragProps}
              onDoubleClick={() => {
                if (picking && retypable) editor.startTyping();
              }}
              onKeyDown={(event) => handleBoxKey(event, retypable)}
            >
              {moved && shown && (
                <div aria-hidden="true" className="absolute inset-0 overflow-hidden opacity-80">
                  <PagePatch url={shown.url} box={box} scale={scale} width={width} height={height} />
                </div>
              )}
            </div>
            {active && picking && !moved && (
              <Handles
                box={box}
                scale={scale}
                handles={handles}
                line={selected?.kind === "object" && (selected.object.kind === "line" || selected.object.kind === "arrow") ? selected.object : null}
                onStart={(event, handle) => startDrag(event, key, handle)}
                dragProps={dragProps}
              />
            )}
          </div>
        );
      })}

      {activeDrag?.handle && selected && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-10" width={width} height={height} viewBox={`0 0 ${view.width} ${view.height}`}>
          {selected.kind === "object" ? (
            <Outline
              object={activeDrag.done ? selected.object : resized(selected.object, activeDrag.handle, activeDrag.dx, activeDrag.dy)}
              scale={scale}
            />
          ) : selected.kind === "graphic" ? (
            <rect
              {...(activeDrag.done
                ? graphicBox(selected.graphic, selected.edit)
                : scaledBox(graphicBox(selected.graphic, selected.edit), activeDrag.handle, activeDrag.dx, activeDrag.dy))}
              fill="none"
              stroke={GUIDE}
              strokeWidth={1.5 / scale}
            />
          ) : (
            <BlockOutline block={selected.block} box={report?.boxes[selected.block.id] ?? selected.block} drag={activeDrag} scale={scale} />
          )}
        </svg>
      )}
      {sketch && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-10" width={width} height={height} viewBox={`0 0 ${view.width} ${view.height}`}>
          <SketchShape sketch={sketch} look={look} scale={scale} />
        </svg>
      )}

      {draft && <TypingBox key={draftId} editor={editor} scale={scale} pageUrl={shown?.url} />}
      {!editor.settled && shown && !drag && !draft && <SlowNotice />}
      {editor.failed && (
        <p role="alert" className="absolute inset-x-0 top-0 bg-danger p-3 text-sm text-danger-foreground">
          {t("This change could not be drawn. Undo it and try something else.")}
        </p>
      )}
    </div>
  );
}

/** Redrawing usually takes a blink, so the bar only appears when it does not. */
function SlowNotice() {
  const t = useT();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 600);
    return () => clearTimeout(timer);
  }, []);
  if (!late) return null;
  return (
    <div className="absolute inset-x-0 top-0 z-20 bg-background/85 p-3">
      <ProgressBar progress={null} label={t("Updating the page...")} />
    </div>
  );
}

/** The part of the drawn page under a box, so what is dragged can be seen moving. */
function PagePatch({ url, box, scale, width, height }: { url: string; box: FrameBox; scale: number; width: number; height: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local data URL from a canvas
    <img
      src={url}
      alt=""
      draggable={false}
      style={{
        width,
        height,
        maxWidth: "none",
        transformOrigin: "0 0",
        // Undoes the turn and the offset of the box, which puts the page back under itself.
        transform: `translate(${-(box.left * scale - 3) - 1}px, ${-(box.top * scale - 2) - 1}px) rotate(${-box.angle}rad)`,
      }}
    />
  );
}

const HANDLE_NAMES: Record<Handle, Msg> = {
  nw: msg("Drag the top left corner"),
  ne: msg("Drag the top right corner"),
  sw: msg("Drag the bottom left corner"),
  se: msg("Drag the bottom right corner"),
  e: msg("Drag the right edge"),
  start: msg("Drag the start"),
  end: msg("Drag the end"),
};
const HANDLE_CURSORS: Record<Handle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
  e: "cursor-ew-resize",
  start: "cursor-crosshair",
  end: "cursor-crosshair",
};

function Handles({
  box,
  scale,
  handles,
  line,
  onStart,
  dragProps,
}: {
  box: FrameBox;
  scale: number;
  handles: Handle[];
  line: { x1: number; y1: number; x2: number; y2: number } | null;
  onStart: (event: React.PointerEvent, handle: Handle) => void;
  dragProps: Pick<React.HTMLAttributes<HTMLElement>, "onPointerMove" | "onPointerUp" | "onPointerCancel">;
}) {
  const t = useT();
  const { left, top, width, height } = box;
  const spots: Record<Handle, [number, number]> = {
    nw: [left, top],
    ne: [left + width, top],
    sw: [left, top + height],
    se: [left + width, top + height],
    e: [left + width, top + height / 2],
    start: line ? [line.x1, line.y1] : [0, 0],
    end: line ? [line.x2, line.y2] : [0, 0],
  };
  return handles.map((handle) => (
    // Sizes can also be typed in the panel, so these need no place in the tab order.
    <span
      key={handle}
      aria-hidden="true"
      title={t(HANDLE_NAMES[handle])}
      // The side handle sits just outside, so it never covers the last letter of a short word.
      style={{ left: spots[handle][0] * scale - (handle === "e" ? 3 : 14), top: spots[handle][1] * scale - 14 }}
      className={`pointer-events-auto absolute z-10 flex h-7 w-7 touch-none items-center justify-center ${HANDLE_CURSORS[handle]}`}
      onPointerDown={(event) => onStart(event, handle)}
      {...dragProps}
    >
      <span className="h-2.5 w-2.5 rounded-sm border border-white bg-[#0e7490]" />
    </span>
  ));
}

const GUIDE = "#0e7490";

function Outline({ object, scale }: { object: PageObject; scale: number }) {
  if (object.kind === "line" || object.kind === "arrow") {
    return <line x1={object.x1} y1={object.y1} x2={object.x2} y2={object.y2} stroke={GUIDE} strokeWidth={1.5 / scale} />;
  }
  return <rect {...objectBounds(object)} fill="none" stroke={GUIDE} strokeWidth={1.5 / scale} />;
}

function BlockOutline({ block, box, drag, scale }: { block: TextBlock; box: FrameBox; drag: Drag; scale: number }) {
  const along = drag.dx * Math.cos(block.angle) + drag.dy * Math.sin(block.angle);
  return (
    <rect
      x={box.left}
      y={box.top}
      width={Math.max(SMALLEST, box.width + along)}
      height={box.height}
      transform={`rotate(${(block.angle * 180) / Math.PI})`}
      fill="none"
      stroke={GUIDE}
      strokeWidth={1.5 / scale}
    />
  );
}

function SketchShape({ sketch, look, scale }: { sketch: Sketch; look: PdfEditor["look"]; scale: number }) {
  const [[x1, y1]] = sketch.points;
  const [x2, y2] = sketch.points[sketch.points.length - 1];
  const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  const pen = { stroke: look.stroke, strokeWidth: look.strokeWidth };
  switch (sketch.tool) {
    case "ink":
      return <polyline points={sketch.points.join(" ")} fill="none" strokeLinecap="round" strokeLinejoin="round" {...pen} />;
    case "line":
      return <line x1={x1} y1={y1} x2={x2} y2={y2} strokeLinecap="round" {...pen} />;
    case "arrow": {
      const head = arrowHead({ x1, y1, x2, y2, strokeWidth: look.strokeWidth });
      return (
        <>
          <line x1={x1} y1={y1} x2={head.neck[0]} y2={head.neck[1]} strokeLinecap="round" {...pen} />
          <polygon points={`${x2},${y2} ${head.left} ${head.right}`} fill={look.stroke} />
        </>
      );
    }
    case "ellipse":
      return (
        <ellipse
          cx={box.x + box.width / 2}
          cy={box.y + box.height / 2}
          rx={box.width / 2}
          ry={box.height / 2}
          fill={look.fill ?? "none"}
          {...pen}
        />
      );
    case "highlight":
      return <rect {...box} fill={look.highlight} style={{ mixBlendMode: "multiply" }} />;
    case "text":
      return <rect {...box} fill="none" stroke={GUIDE} strokeWidth={1 / scale} strokeDasharray={`${4 / scale}`} />;
    default:
      return <rect {...box} fill={look.fill ?? "none"} {...pen} />;
  }
}

/** The usual colour just outside a box, so the page behind the typing box can be covered unseen. */
async function colorAround(url: string, rect: Rect, pageWidth: number): Promise<string> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const ratio = image.naturalWidth / pageWidth;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((rect.width + 8) * ratio));
  canvas.height = Math.max(1, Math.round((rect.height + 4) * ratio));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "#ffffff";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, -(rect.x - 4) * ratio, -(rect.y - 2) * ratio);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const counts = new Map<string, number>();
  let best = "rgb(255, 255, 255)";
  for (let i = 0; i < data.length; i += 4 * 7) {
    const color = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`;
    const count = (counts.get(color) ?? 0) + 1;
    counts.set(color, count);
    if (count > (counts.get(best) ?? 0)) best = color;
  }
  return best;
}

function TypingBox({ editor, scale, pageUrl }: { editor: PdfEditor; scale: number; pageUrl?: string }) {
  const t = useT();
  const { draft, view, edits, report } = editor;
  const field = useRef<HTMLTextAreaElement>(null);
  const [paper, setPaper] = useState("#ffffff");
  const target = draft!.target;
  const style = mainStyle(draft!.spans);
  const metrics = CSS_METRICS[style.family];

  let frame: { angle: number; left: number; top: number; width: number; leading: number; minHeight: number };
  if (target.kind === "block") {
    const { block } = target;
    const edit = edits?.blocks[block.id];
    const grown = style.size / mainStyle(block.spans).size;
    const box = wrapBox(block, { spans: draft!.spans, align: draft!.align, width: edit?.text?.width });
    const [dx, dy] = [edit?.dx ?? 0, edit?.dy ?? 0];
    const leading = block.leading * grown;
    const baseline = block.top + block.baseline * grown + dy * Math.cos(block.angle) - dx * Math.sin(block.angle);
    frame = {
      angle: block.angle,
      left: box.left + dx * Math.cos(block.angle) + dy * Math.sin(block.angle),
      top: baseline - firstLine(leading),
      width: box.width,
      leading,
      minHeight: Math.max(block.height, report?.boxes[block.id]?.height ?? 0),
    };
  } else {
    const { object } = target;
    const leading = 1.2 * style.size;
    frame = {
      angle: 0,
      left: object.x,
      top: object.y + style.size - firstLine(leading),
      width: object.width,
      leading,
      minHeight: leading,
    };
  }

  /** Where a browser puts the baseline inside a line of this height. */
  function firstLine(leading: number): number {
    return (leading - (metrics.ascent + metrics.descent) * style.size) / 2 + metrics.ascent * style.size;
  }

  const covers = target.kind === "block" || editor.edits?.objects.some((object) => object.id === target.object.id);
  const { angle, left, top, width, minHeight } = frame;
  const pageWidth = view!.width;
  useEffect(() => {
    if (!pageUrl || !covers || angle !== 0) return;
    let cancelled = false;
    colorAround(pageUrl, { x: left, y: top, width, height: minHeight }, pageWidth).then(
      (color) => {
        if (!cancelled) setPaper(color);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [pageUrl, covers, angle, left, top, width, minHeight, pageWidth]);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "0";
    element.style.height = `${Math.max(element.scrollHeight, minHeight * scale)}px`;
  }, [draft, minHeight, scale]);

  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  const id = target.kind === "block" ? target.block.id : target.object.id;
  return (
    <div
      className="absolute left-0 top-0 z-20"
      style={{ transform: `rotate(${angle}rad)`, transformOrigin: "0 0" }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <textarea
        ref={field}
        aria-label={t("Text")}
        value={draft!.text}
        spellCheck={false}
        onChange={(event) => editor.type(event.target.value)}
        onBlur={editor.finishTyping}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
          requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-item="${id}"]`)?.focus({ preventScroll: true }));
        }}
        style={{
          left: left * scale,
          top: top * scale,
          width: width * scale + 2,
          fontFamily: cssFontFamily(style),
          fontSize: style.size * scale,
          fontWeight: style.bold ? 700 : 400,
          fontStyle: style.italic ? "italic" : "normal",
          lineHeight: `${frame.leading * scale}px`,
          textAlign: draft!.align === "justify" ? "left" : draft!.align,
          color: style.color,
          caretColor: style.color,
          backgroundColor: covers ? paper : "transparent",
        }}
        className="absolute m-0 block select-text resize-none overflow-hidden whitespace-pre-wrap border-0 p-0 outline outline-2 outline-offset-2 outline-[#0e7490]"
      />
    </div>
  );
}
