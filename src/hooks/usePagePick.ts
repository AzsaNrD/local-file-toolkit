"use client";

import { formatPageRange, otherPages, parsePageRange } from "@/lib/parse-page-range";
import { useUndoable } from "./useUndoable";

/** What happens to the pages someone clicks. The others get the opposite. */
export type PickMeaning = "keep" | "delete";

/** The typed range and the marked pages change together, so undo brings back both. */
interface Pick {
  meaning: PickMeaning;
  pages: Set<number>;
  text: string;
}

/** Choosing pages by clicking thumbnails or typing their numbers, whichever is quicker. */
export function usePagePick(pageCount: number | null, firstMeaning: PickMeaning, enabled: boolean) {
  const nothing: Pick = { meaning: firstMeaning, pages: new Set(), text: "" };
  const history = useUndoable<Pick>(nothing, enabled);
  const { meaning, pages, text } = history.value;

  const typed = pageCount && text.trim() !== "" ? parsePageRange(text, pageCount) : null;
  const error = typed && !typed.ok ? typed.error.message : undefined;
  const marked = [...pages];
  const rest = pageCount ? otherPages(marked, pageCount) : [];
  const [kept, deleted] = meaning === "keep" ? [marked.sort((a, b) => a - b), rest] : [rest, marked];

  return {
    history,
    meaning,
    pages,
    text,
    error,
    /** Both sorted; empty until something is marked. */
    kept: pages.size > 0 ? kept : [],
    deleted: pages.size > 0 ? deleted : [],
    /** For the unsaved-work question: null while there is nothing to lose. */
    work: pages.size > 0 ? history.value : null,
    clear: () => history.restart(nothing),
    setMeaning: (next: PickMeaning) =>
      history.set((current) => (current.meaning === next ? current : { ...current, meaning: next })),
    toggle: (page: number) =>
      history.set((current) => {
        const next = new Set(current.pages);
        if (next.has(page)) next.delete(page);
        else next.add(page);
        return { ...current, pages: next, text: formatPageRange([...next]) };
      }),
    type: (value: string) => {
      const result = pageCount && value.trim() !== "" ? parsePageRange(value, pageCount) : null;
      history.set((current) => {
        if (value.trim() === "") return { ...current, pages: new Set(), text: value };
        return { ...current, pages: result?.ok ? new Set(result.pages) : current.pages, text: value };
      }, "typing");
    },
  };
}

export type PagePick = ReturnType<typeof usePagePick>;
