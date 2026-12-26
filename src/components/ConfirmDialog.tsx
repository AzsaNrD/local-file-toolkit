"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

export interface Question {
  title: string;
  body: string;
  /** Says what happens, not "OK". */
  confirmLabel: string;
  cancelLabel: string;
}

let ask: ((question: Question) => Promise<boolean>) | null = null;

/** The app's own version of window.confirm, for steps that throw work away. */
export function confirmAction(question: Question): Promise<boolean> {
  return ask ? ask(question) : Promise.resolve(false);
}

/** Rendered once, in the root layout. */
export function ConfirmDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const answerRef = useRef<((yes: boolean) => void) | null>(null);
  // Kept after closing, so the text does not vanish while the dialog fades out.
  const [question, setQuestion] = useState<Question | null>(null);
  const id = useId();

  useEffect(() => {
    ask = (next) =>
      new Promise((resolve) => {
        answerRef.current?.(false);
        answerRef.current = resolve;
        setQuestion(next);
        const dialog = dialogRef.current;
        if (!dialog) return;
        // Escape closes without a value, which would otherwise repeat the previous answer.
        dialog.returnValue = "";
        if (!dialog.open) dialog.showModal();
      });
    return () => {
      ask = null;
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
      // Shortcuts of the page behind, such as Delete in the editor, must not see these keys.
      onKeyDown={(event) => event.nativeEvent.stopPropagation()}
      onClose={(event) => {
        answerRef.current?.(event.currentTarget.returnValue === "yes");
        answerRef.current = null;
      }}
      className="motion-dialog m-auto w-[26rem] max-w-[calc(100vw-2rem)] rounded-lg border border-border-strong bg-surface p-0 text-foreground backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-5 p-6">
        <div className="flex flex-col gap-2">
          <h2 id={`${id}-title`} className="font-mono text-lg font-semibold">
            {question?.title}
          </h2>
          <p id={`${id}-body`} className="text-sm text-muted-foreground">
            {question?.body}
          </p>
        </div>
        {/* The safe answer comes first, so it is the one focused and the one Enter picks. */}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => dialogRef.current?.close()} className="max-sm:w-full">
            {question?.cancelLabel}
          </Button>
          <Button type="button" variant="destructive" onClick={() => dialogRef.current?.close("yes")} className="max-sm:w-full">
            {question?.confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
