"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { toAppError } from "@/lib/errors";
import type { OutputFile, RunState } from "@/lib/types";
import { translate } from "@/lib/i18n";

const IDLE_STATE: RunState = {
  status: "idle",
  progress: null,
  detail: null,
  outputs: [],
  error: null,
  elapsedMs: null,
};

/** Throws once the run was cancelled, which is what stops a page-by-page loop between two pages. */
export type SetProgress = (progress: number | null, detail?: string) => void;

/** The one run-state machine every tool page uses (PRD Section 7.2). */
export function useToolRun() {
  const [state, setState] = useState<RunState>(IDLE_STATE);
  const active = useRef<AbortController | null>(null);

  const run = useCallback(
    async (task: (setProgress: SetProgress, signal: AbortSignal) => Promise<OutputFile[]>) => {
      active.current?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      active.current = controller;
      const startedAt = performance.now();
      setState({ ...IDLE_STATE, status: "running" });

      const setProgress: SetProgress = (progress, detail) => {
        signal.throwIfAborted();
        setState((current) => ({
          ...current,
          progress,
          // Calls that only report a percentage leave the batch readout as it was.
          detail: detail === undefined ? current.detail : detail,
        }));
      };

      try {
        const outputs = await task(setProgress, signal);
        if (signal.aborted) return;
        setState({
          status: "success",
          progress: 100,
          detail: null,
          outputs,
          error: null,
          elapsedMs: performance.now() - startedAt,
        });
      } catch (thrown) {
        if (signal.aborted) return;
        setState({ ...IDLE_STATE, status: "error", error: toAppError(thrown) });
      }
    },
    [],
  );

  /** Back to the form, stopping any work. The page keeps its files and options. */
  const reset = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setState(IDLE_STATE);
  }, []);

  const cancel = useCallback(() => {
    reset();
    toast(translate("Stopped. Your files and settings are still here."));
  }, [reset]);

  // Leaving the page stops the work too, so no converter keeps running for a result nobody sees.
  useEffect(() => () => active.current?.abort(), []);

  return { ...state, run, reset, cancel };
}
