"use client";

import { useEffect, useRef, useState } from "react";
import { getToolBySlug } from "@/lib/tools";
import type { AppError } from "@/lib/errors";
import type { EditSession } from "@/lib/pdf/edit/session";
import { countChanges, hasEdits } from "@/lib/pdf/edit/edits";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { confirmAction } from "@/components/ConfirmDialog";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { Pager } from "@/components/PagePreview";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { UndoButtons } from "@/components/UndoButtons";
import { EditInWord } from "@/components/editor/EditInWord";
import { EditorPanel } from "@/components/editor/EditorPanel";
import { EditorStage } from "@/components/editor/EditorStage";
import { EditorToolbar } from "@/components/editor/EditorToolbar";
import { PageRail } from "@/components/editor/PageRail";
import { Button } from "@/components/ui/Button";
import { usePdfEditor } from "@/hooks/usePdfEditor";
import { useToolRun } from "@/hooks/useToolRun";
import { useUnsavedWork } from "@/hooks/useUnsavedWork";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("edit-pdf")!;

/** Pages are drawn sharper than the screen needs at 100%, and never larger than this. */
const MAX_PIXELS = 2600;
const PIXEL_STEP = 400;
const DESK_PADDING = 32;
const LARGEST_FIT = 1.6;

type Opened = { file: File; session: EditSession; error: null } | { file: File; session: null; error: AppError };

export default function EditPdfPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [zoom, setZoom] = useState(1);
  const [deskWidth, setDeskWidth] = useState(0);
  const desk = useRef<HTMLDivElement>(null);
  const run = useToolRun();

  const file = items[0]?.file ?? null;
  const current = opened && opened.file === file ? opened : null;
  const session = current?.session ?? null;
  const busy = run.status === "running";
  const finished = run.status === "success";

  const pixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio;
  const wanted = deskWidth * zoom * Math.max(1.5, pixelRatio);
  // Rounded up to a step, so dragging the window edge does not redraw the page all the time.
  const pixelWidth = deskWidth ? Math.min(MAX_PIXELS, Math.ceil(wanted / PIXEL_STEP) * PIXEL_STEP) : 0;
  const editor = usePdfEditor(session, pixelWidth, !busy && !finished);
  const { changes, pages } = countChanges(editor.history.value);
  useUnsavedWork(changes > 0 || editor.draft ? editor.history.value : null, finished);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    let mine: EditSession | null = null;
    void import("@/lib/pdf/edit/session")
      .then(({ EditSession }) => EditSession.open(file))
      .then((result) => {
        if (result.ok) mine = result.session;
        if (cancelled) mine?.close();
        else setOpened(result.ok ? { file, session: result.session, error: null } : { file, session: null, error: result.error });
      });
    return () => {
      cancelled = true;
      mine?.close();
    };
  }, [file]);

  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDeskWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [session]);

  function openFile(files: File[]) {
    run.reset();
    editor.restart();
    setZoom(1);
    setItems(files.slice(0, 1).map((next) => ({ id: crypto.randomUUID(), file: next })));
  }

  async function mayDiscard(title: string, confirmLabel: string): Promise<boolean> {
    if (changes === 0) return true;
    return confirmAction({
      title,
      body: changes === 1
        ? t("You have 1 change in this PDF that you have not saved. It will be lost.")
        : t("You have {changes} changes in this PDF that you have not saved. They will be lost.", { changes }),
      confirmLabel,
      cancelLabel: t("Keep editing"),
    });
  }

  async function removeFile() {
    if (await mayDiscard(t("Remove this file?"), t("Discard and remove"))) openFile([]);
  }

  async function handleSave() {
    if (!session) return;
    await run.run(async (setProgress) => {
      const result = await session.save(editor.history.value, (done, total) =>
        setProgress((done / total) * 100, t("{done} of {total} pages", { done, total })),
      );
      if (!result.ok) throw result.error;
      return [result.output];
    });
  }

  const pageWidth = editor.view?.width ?? 0;
  const fit = pageWidth ? Math.min(LARGEST_FIT, Math.max(120, deskWidth - DESK_PADDING) / pageWidth) : 1;

  const preview = session ? (
    <section aria-label={t("Editor")} className="flex flex-col gap-3">
      <EditorToolbar editor={editor} zoom={zoom} onZoom={setZoom} disabled={busy || finished}>
        <Pager page={editor.page} pageCount={session.pageCount} onPage={editor.setPage} disabled={busy} />
        <UndoButtons history={editor.history} disabled={busy || finished} />
      </EditorToolbar>
      <div className="flex flex-col gap-3 xl:flex-row">
        {session.pageCount > 1 && (
          <PageRail
            session={session}
            page={editor.page}
            current={editor.thumbs}
            edited={(page) => hasEdits(editor.history.value[page])}
            onPage={editor.setPage}
          />
        )}
        <div
          ref={desk}
          className="min-w-0 flex-1 overflow-auto rounded-lg border border-border bg-muted lg:max-h-[calc(100dvh-15.5rem)]"
        >
          <div className="flex w-max min-w-full p-4">
            <EditorStage key={editor.page} editor={editor} scale={fit * zoom} locked={busy || finished} />
          </div>
        </div>
      </div>
    </section>
  ) : undefined;

  if (finished) {
    return (
      <ToolShell tool={tool} preview={preview} previewLocked>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={file?.size}
            onEdit={run.reset}
            editLabel={t("Back to editing")}
            onReset={() => openFile([])}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  return (
    <ToolShell tool={tool} preview={preview} error={run.status === "error" ? run.error : (current?.error ?? null)}>
      <ToolStep title={t("File")}>
        <div className="flex flex-col gap-4">
          <FileDropzone
            accept={tool.accept}
            multiple={false}
            maxFiles={1}
            currentCount={items.length}
            onAccepted={async (files) => {
              if (await mayDiscard(t("Open another file?"), t("Discard and open"))) openFile(files);
            }}
            disabled={busy}
          />
          <FileList
            items={items}
            onRemove={removeFile}
            onClearAll={removeFile}
            disabled={busy}
          />
          {file && !current && <ProgressBar progress={null} label={t("Opening the PDF...")} />}
        </div>
      </ToolStep>

      {session && <EditorPanel editor={editor} signed={session.signed} />}
      {session && file && !editor.selected && editor.tool === "select" && (
        <EditInWord key={items[0].id} file={file} hasEdits={changes > 0} disabled={busy} />
      )}

      <ToolAction>
        {busy ? (
          <ProgressBar progress={run.progress} label={run.detail ?? t("Saving the PDF...")} onCancel={run.cancel} />
        ) : (
          session && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button type="button" disabled={changes === 0} hint={t("Change something on a page first.")} onClick={handleSave}>
                {t("Save PDF")}
              </Button>
              {changes > 0 && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("{changes} change{s} on {pages} page{s2}", { changes, s: changes === 1 ? "" : "s", pages, s2: pages === 1 ? "" : "s" })}
                </p>
              )}
            </div>
          )
        )}
      </ToolAction>
    </ToolShell>
  );
}
