"use client";

import { useCallback, useEffect, useState } from "react";

interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** Tag of the change that made `present`; a run of changes with one tag counts as one step. */
  tag: string | null;
}

const MAX_STEPS = 100;

export interface Undoable<T> {
  value: T;
  /** Records a step. Changes that share a `tag` in a row (typing in one field) become one step. */
  set: (update: (current: T) => T, tag?: string) => void;
  /** Starts over with a new value and no history, for a new file. */
  restart: (value: T) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * State with undo and redo, also on Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y (Cmd on a Mac) while
 * `enabled`. A text field keeps the browser's own undo while it has focus.
 */
export function useUndoable<T>(initial: T, enabled: boolean): Undoable<T> {
  const [history, setHistory] = useState<History<T>>({ past: [], present: initial, future: [], tag: null });

  const set = useCallback((update: (current: T) => T, tag?: string) => {
    setHistory((current) => {
      const present = update(current.present);
      if (Object.is(present, current.present)) return current;
      const sameStep = tag !== undefined && tag === current.tag;
      return {
        past: sameStep ? current.past : [...current.past, current.present].slice(-MAX_STEPS),
        present,
        future: [],
        tag: tag ?? null,
      };
    });
  }, []);

  const restart = useCallback((value: T) => {
    setHistory({ past: [], present: value, future: [], tag: null });
  }, []);

  const undo = useCallback(() => {
    setHistory((current) =>
      current.past.length === 0
        ? current
        : {
            past: current.past.slice(0, -1),
            present: current.past[current.past.length - 1],
            future: [current.present, ...current.future],
            tag: null,
          },
    );
  }, []);

  const redo = useCallback(() => {
    setHistory((current) =>
      current.future.length === 0
        ? current
        : {
            past: [...current.past, current.present],
            present: current.future[0],
            future: current.future.slice(1),
            tag: null,
          },
    );
  }, []);

  useEffect(() => {
    if (!enabled) return;
    function handleKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLTextAreaElement) return;
      if (target instanceof HTMLInputElement && !["checkbox", "radio", "range", "color", "file"].includes(target.type)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y" && !event.shiftKey) {
        event.preventDefault();
        redo();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [enabled, undo, redo]);

  return {
    value: history.present,
    set,
    restart,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}
