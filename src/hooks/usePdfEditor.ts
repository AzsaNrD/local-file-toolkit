"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { blockText, type Span, type TextAlign, type TextBlock } from "@/lib/pdf/edit/blocks";
import {
  NO_EDITS,
  changesBlock,
  changesGraphic,
  currentSpans,
  mainStyle,
  moveObject,
  restyleBlock,
  restyleSpans,
  retype,
  type BlockEdit,
  type BoxObject,
  type GraphicEdit,
  type PageEdits,
  type PageObject,
  type StyleChange,
} from "@/lib/pdf/edit/edits";
import type { EditFamily } from "@/lib/pdf/edit/fonts";
import type { ApplyReport } from "@/lib/pdf/edit/apply";
import type { EditSession, PageView } from "@/lib/pdf/edit/session";
import { useUndoable } from "./useUndoable";

export type EditorTool = "select" | "text" | "ink" | "highlight" | "rectangle" | "ellipse" | "line" | "arrow";
export type Selection = { kind: "block" | "graphic" | "object"; id: string };

/** Text being typed. It becomes an edit when the box is left, so typing is one step to undo. */
export interface Draft {
  target: { kind: "block"; block: TextBlock } | { kind: "object"; object: Extract<PageObject, { kind: "text" }> };
  spans: Span[];
  /** Kept apart from `spans`, which cannot hold the look of an empty box. */
  text: string;
  align: TextAlign;
}

/** What a new object looks like; the last choice sticks. */
export interface Look {
  stroke: string;
  strokeWidth: number;
  fill: string | null;
  highlight: string;
  family: EditFamily;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
}

const FIRST_LOOK: Look = {
  stroke: "#d32f2f",
  strokeWidth: 2,
  fill: null,
  highlight: "#ffeb3b",
  family: "arimo",
  size: 12,
  color: "#000000",
  bold: false,
  italic: false,
};

interface Drawn {
  page: number;
  edits: PageEdits | undefined;
  url: string;
  report: ApplyReport | null;
}

const UNMOVED = { dx: 0, dy: 0 };
type AllEdits = Record<number, PageEdits>;

export function usePdfEditor(session: EditSession | null, pixelWidth: number, enabled: boolean) {
  const history = useUndoable<AllEdits>({}, enabled);
  const [page, setPageNumber] = useState(1);
  const [tool, setToolState] = useState<EditorTool>("select");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [look, setLook] = useState<Look>(FIRST_LOOK);
  const [loaded, setLoaded] = useState<{ session: EditSession; view: PageView } | null>(null);
  const [drawn, setDrawn] = useState<(Drawn & { session: EditSession }) | null>(null);
  const [failed, setFailed] = useState<{ session: EditSession; page: number; edits: PageEdits | undefined } | null>(null);
  const [thumbs, setThumbs] = useState<{ session: EditSession | null; urls: Record<number, string> }>({ session: null, urls: {} });

  const edits = history.value[page];
  const view = loaded && loaded.session === session && loaded.view.number === page ? loaded.view : null;
  const shown = drawn && drawn.session === session && drawn.page === page ? drawn : null;
  const report = shown?.report ?? null;

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    session.view(page).then(
      (next) => {
        if (cancelled) return;
        setLoaded({ session, view: next });
        // New text starts out looking like the text that is already there.
        const styles = next.blocks.flatMap((block) => block.spans);
        if (styles.length > 0) {
          const main = mainStyle(styles);
          setLook((current) => ({ ...current, family: main.family, size: Math.round(main.size * 2) / 2 }));
        }
      },
      () => {
        if (!cancelled) setFailed({ session, page, edits: undefined });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [session, page]);

  useEffect(() => {
    if (!session || pixelWidth === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      session.render(page, edits, pixelWidth).then(
        (result) => {
          if (cancelled) return;
          setDrawn({ session, page, edits, ...result });
          setThumbs((current) => ({
            session,
            urls: { ...(current.session === session ? current.urls : {}), [page]: result.url },
          }));
        },
        () => {
          if (!cancelled) setFailed({ session, page, edits });
        },
      );
    }, 30);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session, page, edits, pixelWidth]);

  const { set } = history;
  const update = useCallback(
    (change: (current: PageEdits) => PageEdits, tag?: string) =>
      set((all) => ({ ...all, [page]: change(all[page] ?? NO_EDITS) }), tag && `${page} ${tag}`),
    [set, page],
  );

  const editBlock = useCallback(
    (id: string, change: (current: BlockEdit) => BlockEdit, tag?: string) =>
      update((current) => {
        const next = change(current.blocks[id] ?? UNMOVED);
        const blocks = { ...current.blocks };
        if (changesBlock(next)) blocks[id] = next;
        else delete blocks[id];
        return { ...current, blocks };
      }, tag),
    [update],
  );

  const editGraphic = useCallback(
    (id: string, change: (current: GraphicEdit) => GraphicEdit, tag?: string) =>
      update((current) => {
        const next = change(current.graphics[id] ?? UNMOVED);
        const graphics = { ...current.graphics };
        if (changesGraphic(next)) graphics[id] = next;
        else delete graphics[id];
        return { ...current, graphics };
      }, tag),
    [update],
  );

  const editObject = useCallback(
    (id: string, change: (current: PageObject) => PageObject, tag?: string) =>
      update(
        (current) => ({ ...current, objects: current.objects.map((object) => (object.id === id ? change(object) : object)) }),
        tag,
      ),
    [update],
  );

  // Undo can take away what was selected.
  const selected = useMemo(() => {
    if (!selection || !view) return null;
    if (selection.kind === "object") {
      const object = edits?.objects.find((item) => item.id === selection.id);
      return object ? ({ kind: "object", object } as const) : null;
    }
    if (selection.kind === "graphic") {
      const graphic = view.graphics.find((item) => item.id === selection.id);
      const edit = edits?.graphics[selection.id];
      return graphic && !edit?.removed ? ({ kind: "graphic", graphic, edit } as const) : null;
    }
    const block = view.blocks.find((item) => item.id === selection.id);
    const edit = edits?.blocks[selection.id];
    return block && !edit?.removed ? ({ kind: "block", block, edit } as const) : null;
  }, [selection, view, edits]);

  const setPage = useCallback((next: number) => {
    setPageNumber(next);
    setSelection(null);
    setDraft(null);
  }, []);

  const setTool = useCallback((next: EditorTool) => {
    setToolState(next);
    if (next !== "select") setSelection(null);
  }, []);

  const addObject = useCallback(
    (object: PageObject, keepTool = false) => {
      update((current) => ({ ...current, objects: [...current.objects, object] }));
      if (keepTool) return;
      setToolState("select");
      setSelection({ kind: "object", id: object.id });
    },
    [update],
  );

  function move(dx: number, dy: number, tag?: string) {
    if (!selected) return;
    const shift = <T extends { dx: number; dy: number }>(edit: T): T => ({ ...edit, dx: edit.dx + dx, dy: edit.dy + dy });
    if (selected.kind === "object") editObject(selected.object.id, (object) => moveObject(object, dx, dy), tag);
    else if (selected.kind === "graphic") editGraphic(selected.graphic.id, shift, tag);
    else editBlock(selected.block.id, shift, tag);
  }

  function remove() {
    if (!selected) return;
    if (selected.kind === "object") {
      const { id } = selected.object;
      update((current) => ({ ...current, objects: current.objects.filter((object) => object.id !== id) }));
    } else if (selected.kind === "graphic") {
      editGraphic(selected.graphic.id, () => ({ dx: 0, dy: 0, removed: true }));
    } else {
      editBlock(selected.block.id, () => ({ dx: 0, dy: 0, removed: true }));
    }
    setSelection(null);
  }

  /** A copy of a paragraph of the page becomes a text box of its own. */
  function duplicate() {
    if (!selected || selected.kind === "graphic") return;
    const id = crypto.randomUUID();
    if (selected.kind === "object") {
      addObject({ ...moveObject(selected.object, 12, 12), id });
      return;
    }
    const { block, edit } = selected;
    const box = report?.boxes[block.id] ?? block;
    const spans = currentSpans(block, edit);
    addObject({
      kind: "text",
      id,
      x: box.left + 12,
      y: box.top + 12,
      width: box.width + 1,
      spans,
      align: edit?.text?.align ?? block.align,
    });
  }

  function restyle(change: StyleChange, tag?: string) {
    if (!selected) return;
    if (selected.kind === "block") {
      editBlock(selected.block.id, (edit) => restyleBlock(selected.block, edit, change), tag);
    } else if (selected.kind === "object" && selected.object.kind === "text") {
      editObject(
        selected.object.id,
        (object) =>
          object.kind === "text"
            ? { ...object, spans: restyleSpans(object.spans, change), align: change.align ?? object.align }
            : object,
        tag,
      );
    }
  }

  function startTyping() {
    if (!selected) return;
    if (selected.kind === "object") {
      const { object } = selected;
      if (object.kind !== "text") return;
      setDraft({ target: { kind: "object", object }, spans: object.spans, text: blockText(object), align: object.align });
    } else if (selected.kind === "block" && selected.block.retypable) {
      const { block, edit } = selected;
      const spans = currentSpans(block, edit);
      setDraft({ target: { kind: "block", block }, spans, text: blockText({ spans }), align: edit?.text?.align ?? block.align });
    }
  }

  function startTextBox(x: number, y: number, width: number) {
    const span: Span = {
      text: "",
      source: null,
      family: look.family,
      bold: look.bold,
      italic: look.italic,
      size: look.size,
      color: look.color,
      fill: null,
      opacity: 1,
      stretch: 1,
      slant: 0,
      outline: 0,
      rise: 0,
    };
    setSelection(null);
    setToolState("select");
    setDraft({
      target: { kind: "object", object: { kind: "text", id: crypto.randomUUID(), x, y, width, spans: [span], align: "left" } },
      spans: [span],
      text: "",
      align: "left",
    });
  }

  function type(text: string) {
    setDraft((current) => {
      if (!current) return current;
      const [first] = current.spans;
      // Emptying the box and starting over keeps the look it had.
      const spans = current.text === "" ? [{ ...first, text }] : retype(current.spans, text);
      return { ...current, text, spans: spans.length > 0 ? spans : [{ ...first, text: "" }] };
    });
  }

  function finishTyping() {
    if (!draft) return;
    setDraft(null);
    const { target, spans, align, text } = draft;
    const empty = text.trim() === "";
    if (target.kind === "object") {
      const { object } = target;
      const exists = edits?.objects.some((item) => item.id === object.id);
      if (empty) {
        if (exists) update((current) => ({ ...current, objects: current.objects.filter((item) => item.id !== object.id) }));
      } else if (exists) {
        if (blockText(object) !== text) editObject(object.id, () => ({ ...object, spans }));
      } else {
        addObject({ ...object, spans });
      }
      return;
    }
    const { block } = target;
    if (blockText({ spans: currentSpans(block, edits?.blocks[block.id]) }) === text) return;
    editBlock(block.id, (edit) =>
      empty ? { dx: 0, dy: 0, removed: true } : { dx: edit.dx, dy: edit.dy, text: { ...edit.text, spans, align } },
    );
  }

  function restart() {
    history.restart({});
    setPage(1);
    setToolState("select");
  }

  const changeLook = (change: Partial<Look>) => setLook((current) => ({ ...current, ...change }));

  /** Colours and line width of the selected drawing, also remembered for the next one. */
  function repaint(change: { stroke?: string | null; fill?: string | null; strokeWidth?: number }, tag?: string) {
    if (selected?.kind !== "object") return;
    const { object } = selected;
    editObject(object.id, (current) => ({ ...current, ...change }) as BoxObject, tag);
    if (object.kind === "highlight") {
      if (change.fill) changeLook({ highlight: change.fill });
    } else {
      changeLook({
        ...(change.stroke ? { stroke: change.stroke } : {}),
        ...(change.fill !== undefined ? { fill: change.fill } : {}),
        ...(change.strokeWidth ? { strokeWidth: change.strokeWidth } : {}),
      });
    }
  }

  return {
    history,
    page,
    setPage,
    tool,
    setTool,
    look,
    changeLook,
    view,
    edits,
    /** The drawing on screen, and whether it already includes the latest edits. */
    shown,
    settled: shown !== null && shown.edits === edits,
    failed: failed !== null && failed.session === session && failed.page === page && failed.edits === edits,
    report,
    thumbs: thumbs.session === session ? thumbs.urls : {},
    selected,
    select: setSelection,
    draft,
    startTyping,
    startTextBox,
    type,
    finishTyping,
    cancelTyping: () => setDraft(null),
    addObject,
    editBlock,
    editGraphic,
    editObject,
    move,
    remove,
    duplicate,
    restyle,
    repaint,
    restart,
  };
}

export type PdfEditor = ReturnType<typeof usePdfEditor>;
