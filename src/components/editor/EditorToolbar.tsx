"use client";

import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Circle,
  Highlighter,
  ImagePlus,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  Type,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { EditorTool, PdfEditor } from "@/hooks/usePdfEditor";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const TOOLS: { value: EditorTool; label: Msg; icon: LucideIcon }[] = [
  { value: "select", label: msg("Select"), icon: MousePointer2 },
  { value: "text", label: msg("Text"), icon: Type },
  { value: "highlight", label: msg("Highlight"), icon: Highlighter },
  { value: "ink", label: msg("Draw"), icon: Pencil },
  { value: "rectangle", label: msg("Rectangle"), icon: Square },
  { value: "ellipse", label: msg("Ellipse"), icon: Circle },
  { value: "line", label: msg("Line"), icon: Minus },
  { value: "arrow", label: msg("Arrow"), icon: ArrowUpRight },
];

export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export interface EditorToolbarProps {
  editor: PdfEditor;
  /** Relative to the page fitting the width. */
  zoom: number;
  onZoom: (zoom: number) => void;
  disabled?: boolean;
  /** Controls that share the second row with the zoom. */
  children?: React.ReactNode;
}

/** Icon over name: nobody should have to hover to find out what a button draws. */
const TOOL_BUTTON =
  "flex h-14 min-w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-md border px-1.5 text-xs font-medium focus-ring disabled:pointer-events-none disabled:opacity-50";
const TOOL_IDLE = "border-border-strong bg-surface text-foreground hover:border-accent hover:text-accent";

export function EditorToolbar({ editor, zoom, onZoom, disabled, children }: EditorToolbarProps) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const step = ZOOM_STEPS.indexOf(zoom);

  async function addPicture(file: File) {
    const { view } = editor;
    if (!view) return;
    try {
      const bitmap = await createImageBitmap(file);
      const shape = bitmap.height / bitmap.width;
      const width = Math.min(bitmap.width * 0.75, view.width * 0.5, (view.height * 0.5) / shape);
      bitmap.close();
      const height = width * shape;
      editor.addObject({
        kind: "image",
        id: crypto.randomUUID(),
        file,
        x: (view.width - width) / 2,
        y: (view.height - height) / 2,
        width,
        height,
      });
      setProblem(null);
    } catch {
      setProblem(t("{fileName} could not be opened as a picture. Use a PNG or JPG file.", { fileName: file.name }));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {/* On a phone the tools are one row that slides sideways, so the page stays in view. */}
      <div role="group" aria-label={t("Editing tools")} className="-mx-4 flex gap-1 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:p-0">
          {TOOLS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              aria-pressed={editor.tool === value}
              disabled={disabled}
              onClick={() => editor.setTool(value)}
              className={`${TOOL_BUTTON} ${
                editor.tool === value
                  ? "border-accent bg-accent text-accent-foreground"
                  : TOOL_IDLE
              }`}
            >
              <Icon aria-hidden="true" className="h-4 w-4" />
              {t(label)}
            </button>
          ))}
          <button
            type="button"
            disabled={disabled}
            onClick={() => picker.current?.click()}
            className={`${TOOL_BUTTON} ${TOOL_IDLE}`}
          >
            <ImagePlus aria-hidden="true" className="h-4 w-4" />
            {t("Picture")}
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void addPicture(file);
            }}
          />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <div role="group" aria-label={t("Zoom")} className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("Zoom out")}
            disabled={step <= 0}
            onClick={() => onZoom(ZOOM_STEPS[step - 1])}
            className="w-11 px-0"
          >
            <ZoomOut aria-hidden="true" className="h-4 w-4" />
          </Button>
          <span role="status" className="min-w-12 text-center font-mono text-sm tabular-nums text-foreground">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("Zoom in")}
            disabled={step >= ZOOM_STEPS.length - 1}
            onClick={() => onZoom(ZOOM_STEPS[step + 1])}
            className="w-11 px-0"
          >
            <ZoomIn aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
