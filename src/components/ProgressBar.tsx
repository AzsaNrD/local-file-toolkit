"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useT } from "@/hooks/useT";

export interface ProgressBarProps {
  /** 0 to 100, or null for an indeterminate operation. */
  progress: number | null;
  label?: string;
  /** What is being worked on right now, for a batch ("File 2 of 5 · name.docx"). */
  detail?: string | null;
  /** Shows a Cancel button. Leave it out for loading that the person did not start. */
  onCancel?: () => void;
}

export function ProgressBar({ progress, label, detail, onCancel }: ProgressBarProps) {
  const t = useT();
  const determinate = progress !== null;
  const containerRef = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState(0);

  // The Run button unmounts when work starts, which drops keyboard focus to
  // <body>. Only in that case is focus moved here, so it keeps the user
  // anchored and screen readers read the label. Focus still sitting on a real
  // control (e.g. the dropzone while previews render) is left alone.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      containerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  // A long conversion with a bar that does not move reads as frozen; a running clock shows it is not.
  useEffect(() => {
    const timer = setInterval(() => setSeconds((current) => current + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const readout = [determinate ? `${Math.round(progress)}%` : null, seconds >= 3 ? `${seconds}s` : null]
    .filter(Boolean)
    .join(" · ");

  const bar = (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="progressbar"
      aria-valuenow={determinate ? Math.round(progress) : undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? t("Working")}
      className="flex flex-col gap-2 outline-none"
    >
      <div className="h-2 w-full overflow-hidden rounded-sm bg-muted">
        {determinate ? (
          <div
            className="h-full rounded-sm bg-accent transition-[width] duration-150"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        ) : (
          <div className="animate-progress-slide h-full w-1/3 rounded-sm bg-accent motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-60" />
        )}
      </div>
      <div className="flex items-baseline justify-between gap-3 font-mono text-sm text-muted-foreground">
        <p>{label}</p>
        {readout && <p className="shrink-0 tabular-nums">{readout}</p>}
      </div>
      {detail && <p className="break-all font-mono text-xs text-muted-foreground">{detail}</p>}
    </div>
  );
  if (!onCancel) return bar;

  // Outside the progressbar element: assistive technology ignores anything nested in one.
  return (
    <div className="flex flex-col gap-4">
      {bar}
      <Button type="button" variant="secondary" onClick={onCancel} className="self-start">
        {t("Cancel")}
      </Button>
    </div>
  );
}
