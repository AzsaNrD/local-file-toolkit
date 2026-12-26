"use client";

import Link from "next/link";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Copy, Info, Italic, PencilLine, Trash2 } from "lucide-react";
import { ToolStep } from "@/components/ToolShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import type { PdfEditor } from "@/hooks/usePdfEditor";
import type { Span, TextAlign } from "@/lib/pdf/edit/blocks";
import {
  currentSpans,
  fitGraphic,
  fitObject,
  graphicBox,
  mainStyle,
  objectBounds,
  type PageObject,
  type StyleChange,
} from "@/lib/pdf/edit/edits";
import { EDIT_FAMILIES, type EditFamily } from "@/lib/pdf/edit/fonts";
import type { Graphic } from "@/lib/pdf/edit/graphics";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const ALIGNMENTS: { value: TextAlign; label: Msg; icon: typeof AlignLeft }[] = [
  { value: "left", label: msg("Align left"), icon: AlignLeft },
  { value: "center", label: msg("Center"), icon: AlignCenter },
  { value: "right", label: msg("Align right"), icon: AlignRight },
  { value: "justify", label: msg("Justify"), icon: AlignJustify },
];

const TITLES: Record<PageObject["kind"], Msg> = {
  text: msg("Text box"),
  image: msg("Picture"),
  rectangle: msg("Rectangle"),
  ellipse: msg("Ellipse"),
  highlight: msg("Highlight"),
  line: msg("Line"),
  arrow: msg("Arrow"),
  ink: msg("Drawing"),
};

const GRAPHIC_TITLES: Record<Graphic["kind"], Msg> = {
  picture: msg("Selected picture"),
  drawing: msg("Selected drawing"),
  line: msg("Selected line"),
};

const NEW_TITLES = {
  rectangle: msg("New rectangle"),
  ellipse: msg("New ellipse"),
  line: msg("New line"),
  arrow: msg("New arrow"),
};

function Toggle({
  label,
  icon: Icon,
  pressed,
  onClick,
}: {
  label: string;
  icon: typeof Bold;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-md border focus-ring ${
        pressed ? "border-accent bg-accent text-accent-foreground" : "border-border-strong bg-surface text-foreground hover:border-accent"
      }`}
    >
      <Icon aria-hidden="true" className="h-4 w-4" />
    </button>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm font-medium text-foreground">
      {label}
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-16 cursor-pointer rounded-md border border-border-strong bg-surface p-1 focus-ring"
      />
    </label>
  );
}

function OptionalColor({
  label,
  colorLabel,
  value,
  fallback,
  onChange,
}: {
  label: string;
  colorLabel: string;
  value: string | null;
  fallback: string;
  onChange: (color: string | null) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-foreground">
        <input
          type="checkbox"
          checked={value !== null}
          onChange={(event) => onChange(event.target.checked ? fallback : null)}
          className="h-4 w-4 accent-accent"
        />
        {label}
      </label>
      {value !== null && <ColorField label={colorLabel} value={value} onChange={onChange} />}
    </div>
  );
}

/** Changing the size on every keystroke would jump through 1 on the way to 14. */
function SizeField({ value, onCommit, label }: { value: number; onCommit: (size: number) => void; label?: string }) {
  const t = useT();
  const rounded = Math.round(value * 10) / 10;
  function commit(input: HTMLInputElement) {
    const size = Number(input.value);
    if (!Number.isFinite(size) || size <= 0) input.value = String(rounded);
    else if (Math.abs(size - rounded) > 0.05) onCommit(Math.min(2000, Math.max(1, size)));
  }
  return (
    <Input
      key={rounded}
      label={`${label ?? t("Size")} (pt)`}
      type="number"
      min={1}
      step={0.5}
      defaultValue={rounded}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit(event.currentTarget);
      }}
    />
  );
}

function TextFields({
  style,
  align,
  original,
  onChange,
}: {
  style: Pick<Span, "family" | "source" | "size" | "color" | "bold" | "italic">;
  align: TextAlign | null;
  /** Name of the PDF's own font, when the text can go back to it. */
  original: string | null;
  onChange: (change: StyleChange, tag?: string) => void;
}) {
  const t = useT();
  return (
    <>
      <Select
        label={t("Font")}
        options={[...(original ? [{ value: "original", label: t("{original} (from this PDF)", { original }) }] : []), ...EDIT_FAMILIES]}
        value={style.source && original ? "original" : style.family}
        onChange={(event) => onChange({ family: event.target.value as EditFamily | "original" })}
      />
      <div className="grid grid-cols-2 items-end gap-3">
        <SizeField value={style.size} onCommit={(size) => onChange({ size })} />
        <div className="flex gap-1">
          <Toggle label={t("Bold")} icon={Bold} pressed={style.bold} onClick={() => onChange({ bold: !style.bold })} />
          <Toggle label={t("Italic")} icon={Italic} pressed={style.italic} onClick={() => onChange({ italic: !style.italic })} />
        </div>
      </div>
      <ColorField label={t("Color")} value={style.color} onChange={(color) => onChange({ color }, "color")} />
      {align && (
        <div role="group" aria-label={t("Alignment")} className="flex gap-1">
          {ALIGNMENTS.map(({ value, label, icon }) => (
            <Toggle key={value} label={t(label)} icon={icon} pressed={align === value} onClick={() => onChange({ align: value })} />
          ))}
        </div>
      )}
    </>
  );
}

function Note({ children, warning = false }: { children: React.ReactNode; warning?: boolean }) {
  return (
    <div
      role={warning ? "status" : undefined}
      className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground"
    >
      <Info aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${warning ? "text-danger" : "text-accent"}`} />
      <p>{children}</p>
    </div>
  );
}

/** A picture or drawing the PDF came with. */
function GraphicPanel({ editor }: { editor: PdfEditor }) {
  const t = useT();
  const { selected } = editor;
  if (selected?.kind !== "graphic") return null;
  const { graphic, edit } = selected;
  const box = graphicBox(graphic, edit);
  const side = graphic.width >= graphic.height ? "width" : "height";
  return (
    <ToolStep title={t(GRAPHIC_TITLES[graphic.kind])}>
      <div className="flex flex-col gap-4">
        <SizeField
          label={side === "width" ? t("Width") : t("Height")}
          value={box[side]}
          onCommit={(size) => {
            const ratio = size / box[side];
            editor.editGraphic(graphic.id, (current) =>
              fitGraphic(graphic, current, { ...box, width: box.width * ratio, height: box.height * ratio }),
            );
          }}
        />
        <Note>
          {graphic.kind === "picture"
            ? t("Moving or resizing keeps the picture at its original quality. Text on top of it does not move along.")
            : t("Shapes that touch each other move as one drawing. Text on top of it does not move along.")}
        </Note>
        <Button type="button" variant="secondary" size="sm" aria-keyshortcuts="Delete" onClick={editor.remove} className="self-start">
          <Trash2 aria-hidden="true" className="h-4 w-4" />
          {t("Delete")}
        </Button>
      </div>
    </ToolStep>
  );
}

function SelectedPanel({ editor }: { editor: PdfEditor }) {
  const t = useT();
  const { selected, report, view } = editor;
  if (!selected || !view || selected.kind === "graphic") return null;
  const isBlock = selected.kind === "block";
  const id = isBlock ? selected.block.id : selected.object.id;
  const object = isBlock ? null : selected.object;
  const spans = isBlock ? currentSpans(selected.block, selected.edit) : object?.kind === "text" ? object.spans : null;
  const retypable = isBlock ? selected.block.retypable : object?.kind === "text";
  const source = isBlock ? selected.block.spans[0].source : (spans?.find((span) => span.source)?.source ?? null);
  const family = spans && EDIT_FAMILIES.find((item) => item.value === mainStyle(spans).family)?.label.split(" ")[0];
  const bounds = object && objectBounds(object, report?.boxes[id]?.height);

  return (
    <ToolStep title={isBlock ? t("Selected text") : t(TITLES[object!.kind])}>
      <div className="flex flex-col gap-4">
        {retypable && (
          <Button type="button" onClick={editor.startTyping} className="self-start">
            <PencilLine aria-hidden="true" className="h-4 w-4" />
            {t("Edit the words")}
          </Button>
        )}
        {isBlock && !retypable && (
          <Note>
            {t("The letters of this text cannot be typed again here, because of its script or the way the PDF stores it. You can still move, resize, recolor or delete it.")}
          </Note>
        )}
        {report?.overflow.includes(id) && (
          <Note warning>{t("This text now runs over what is below it. Shorten it, make it smaller, or move something.")}</Note>
        )}
        {report?.substituted.includes(id) && (
          <Note>
            {t("The PDF's own font lacks some of these letters, so {family} is used for this text. Check that it looks right next to the rest.", { family })}
          </Note>
        )}
        {spans && retypable && (
          <TextFields
            style={mainStyle(spans)}
            align={isBlock ? (selected.edit?.text?.align ?? selected.block.align) : object?.kind === "text" ? object.align : null}
            original={source ? view.runs.fonts[source]?.name || t("Original font") : null}
            onChange={editor.restyle}
          />
        )}
        {spans && !retypable && (
          <>
            <SizeField value={mainStyle(spans).size} onCommit={(size) => editor.restyle({ size })} />
            <ColorField label={t("Color")} value={mainStyle(spans).color} onChange={(color) => editor.restyle({ color }, "color")} />
          </>
        )}
        {object && bounds && object.kind !== "text" && object.kind !== "ink" && object.kind !== "line" && object.kind !== "arrow" && (
          <div className="grid grid-cols-2 gap-3">
            <SizeField
              label={t("Width")}
              value={bounds.width}
              onCommit={(width) => editor.editObject(id, (current) => fitObject(current, { ...bounds, width }, bounds))}
            />
            {object.kind !== "image" && (
              <SizeField
                label={t("Height")}
                value={bounds.height}
                onCommit={(height) => editor.editObject(id, (current) => fitObject(current, { ...bounds, height }, bounds))}
              />
            )}
          </div>
        )}
        {object?.kind === "text" && (
          <SizeField
            label={t("Box width")}
            value={object.width}
            onCommit={(width) => editor.editObject(id, (current) => fitObject(current, { ...bounds!, width }, bounds!))}
          />
        )}
        {object?.kind === "highlight" && (
          <ColorField
            label={t("Color")}
            value={object.fill ?? editor.look.highlight}
            onChange={(fill) => editor.repaint({ fill }, "fill")}
          />
        )}
        {(object?.kind === "rectangle" || object?.kind === "ellipse") && (
          <>
            <OptionalColor
              label={t("Outline")}
              colorLabel={t("Outline color")}
              value={object.stroke}
              fallback={editor.look.stroke}
              onChange={(stroke) => editor.repaint({ stroke }, "stroke")}
            />
            <OptionalColor label={t("Fill")} colorLabel={t("Fill color")} value={object.fill} fallback="#ffffff" onChange={(fill) => editor.repaint({ fill }, "fill")} />
            {object.fill && (
              <Note>{t("A filled shape only covers what is under it. To remove private details for good, use Redact PDF.")}</Note>
            )}
          </>
        )}
        {(object?.kind === "line" || object?.kind === "arrow" || object?.kind === "ink") && (
          <ColorField label={t("Color")} value={object.stroke} onChange={(stroke) => editor.repaint({ stroke }, "stroke")} />
        )}
        {object && "strokeWidth" in object && object.kind !== "highlight" && object.stroke && (
          <Slider
            label={t("Line width")}
            min={0.5}
            max={12}
            step={0.5}
            value={object.strokeWidth}
            onChange={(strokeWidth) => editor.repaint({ strokeWidth }, "width")}
            formatValue={(value) => `${value} pt`}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {(!isBlock || (retypable && selected.block.angle === 0)) && (
            <Button type="button" variant="secondary" size="sm" aria-keyshortcuts="Control+D Meta+D" onClick={editor.duplicate}>
              <Copy aria-hidden="true" className="h-4 w-4" />
              {t("Duplicate")}
            </Button>
          )}
          <Button type="button" variant="secondary" size="sm" aria-keyshortcuts="Delete" onClick={editor.remove}>
            <Trash2 aria-hidden="true" className="h-4 w-4" />
            {t("Delete")}
          </Button>
        </div>
      </div>
    </ToolStep>
  );
}

/** Settings for what the active tool is about to draw. */
function ToolPanel({ editor }: { editor: PdfEditor }) {
  const t = useT();
  const { tool, look, changeLook } = editor;
  const marker = tool === "highlight";
  const shape = tool === "rectangle" || tool === "ellipse";
  return (
    <ToolStep title={tool === "text" ? t("New text") : marker ? t("Highlight") : tool === "ink" ? t("Draw") : t(NEW_TITLES[tool as keyof typeof NEW_TITLES])}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {tool === "text"
            ? t("Click where the text should start, then type.")
            : marker
              ? t("Drag over what to mark. Press Select when you are done.")
              : tool === "ink"
                ? t("Draw on the page. Press Select when you are done.")
                : t("Drag on the page to draw it.")}
        </p>
        {tool === "text" ? (
          <TextFields
            style={{ ...look, source: null }}
            align={null}
            original={null}
            onChange={(change) => {
              if (change.family === "original") return;
              const { family, bold, italic, size, color } = change;
              changeLook(Object.fromEntries(Object.entries({ family, bold, italic, size, color }).filter(([, value]) => value !== undefined)));
            }}
          />
        ) : marker ? (
          <ColorField label={t("Color")} value={look.highlight} onChange={(highlight) => changeLook({ highlight })} />
        ) : (
          <>
            <ColorField label={shape ? t("Outline color") : t("Color")} value={look.stroke} onChange={(stroke) => changeLook({ stroke })} />
            {shape && <OptionalColor label={t("Fill")} colorLabel={t("Fill color")} value={look.fill} fallback="#ffffff" onChange={(fill) => changeLook({ fill })} />}
            <Slider
              label={t("Line width")}
              min={0.5}
              max={12}
              step={0.5}
              value={look.strokeWidth}
              onChange={(strokeWidth) => changeLook({ strokeWidth })}
              formatValue={(value) => `${value} pt`}
            />
          </>
        )}
      </div>
    </ToolStep>
  );
}

export function EditorPanel({ editor, signed }: { editor: PdfEditor; signed: boolean }) {
  const t = useT();
  const { view, report } = editor;
  return (
    <>
      {signed && (
        <Note warning>
          {t("This PDF has a digital signature. Saving any change breaks it, and readers will report the signature as invalid.")}
        </Note>
      )}
      {view?.runs.locked && (
        <Note warning>
          {t("The text of this page is stored in a way this tool cannot change safely, so it is left as it is. You can still add text, pictures and shapes.")}
        </Note>
      )}
      {view?.scanned && (
        <Note>
          {t("This page has no text to edit: the words are part of a picture. You can add text, pictures and shapes on top.")}{" "}
          <Link href="/tools/ocr-pdf" className="text-accent underline underline-offset-4 focus-ring">
            {t("Make PDF searchable")}
          </Link>{" "}
          {t("lets you search and copy the words, but not change them.")}
        </Note>
      )}
      {report && report.missing.length > 0 && (
        <Note warning>
          {t("These letters are not in any font of this tool and are left out: {letters}", { letters: report.missing.slice(0, 20).join(" ") })}
        </Note>
      )}
      {editor.selected?.kind === "graphic" ? (
        <GraphicPanel key={editor.selected.graphic.id} editor={editor} />
      ) : editor.selected ? (
        <SelectedPanel editor={editor} />
      ) : editor.tool !== "select" ? (
        <ToolPanel editor={editor} />
      ) : (
        <ToolStep title={t("How to edit")}>
          <ul className="flex list-disc flex-col gap-2 pl-4 text-sm text-foreground">
            <li>{t("Double-click text to change the words.")}</li>
            <li>{t("Click text, a picture or a drawing to select it. Then drag it to move it, or press Delete to remove it.")}</li>
            <li>{t("Drag a corner to resize a picture or drawing.")}</li>
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">
            {t("Text wraps inside its own paragraph. It does not push the paragraphs below it down, and it does not flow on to the next page.")}
          </p>
        </ToolStep>
      )}
    </>
  );
}
