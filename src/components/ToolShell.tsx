import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import type { AppError } from "@/lib/errors";
import type { ToolDefinition } from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { ToolIcon } from "@/components/ToolIcon";
import { useT } from "@/hooks/useT";

export interface ToolShellProps {
  tool: ToolDefinition;
  /** PRD 10.5 error state: shown as a persistent alert, files stay put so the user can retry. */
  error?: AppError | null;
  /**
   * What the tool is working on: the page, or its thumbnails. With it, a wide screen shows the
   * preview on the left and the steps in a panel beside it. Without it the steps get one column.
   */
  preview?: React.ReactNode;
  /** The result is on screen: the preview stays visible but cannot be edited behind it. */
  previewLocked?: boolean;
  children: React.ReactNode;
}

/** The one layout every tool page shares (PRD Section 10.2). */
export function ToolShell({ tool, error, preview, previewLocked = false, children }: ToolShellProps) {
  const t = useT();
  // The built page carries the English name; the tab and the history follow the chosen language.
  const title = t(tool.title);
  useEffect(() => {
    const wanted = `${title} | Local File Toolkit`;
    const apply = () => {
      if (document.title !== wanted) document.title = wanted;
    };
    apply();
    // Next puts the built name back a moment after the page starts.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
  const split = Boolean(preview);
  return (
    <main className={`animate-fade-in mx-auto flex w-full flex-col gap-5 px-4 py-6 sm:px-6 ${split ? "max-w-[100rem]" : "max-w-3xl lg:py-10"}`}>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          {/* The same icon as the tool's row on the home page, so the two read as one place. */}
          <ToolIcon name={tool.icon} className="h-6 w-6 shrink-0 text-accent" />
          <h1 className="font-mono text-xl font-semibold text-foreground">{title}</h1>
        </div>
        <p className="text-sm text-muted-foreground">{t(tool.description)}</p>
      </div>
      {error && (
        <div
          role="alert"
          className="animate-result-in flex items-start gap-2 rounded-md border border-danger bg-danger/10 p-3 text-sm text-danger"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error.message}</p>
        </div>
      )}
      {/* The steps keep their place in the tree when a preview appears beside them, so nothing typed is lost. */}
      <div className={split ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start" : ""}>
        {split && <div key="preview" className="min-w-0" inert={previewLocked}>{preview}</div>}
        <div
          key="steps"
          className={`flex min-w-0 flex-col gap-5 ${
            split ? "lg:sticky lg:top-0 lg:max-h-[calc(100dvh-7.75rem)] lg:overflow-y-auto lg:px-1 lg:pt-1 lg:[scrollbar-gutter:stable]" : ""
          }`}
        >
          {children}
        </div>
      </div>
    </main>
  );
}

export interface ToolStepProps {
  title: string;
  children: React.ReactNode;
}

export function ToolStep({ title, children }: ToolStepProps) {
  return (
    <Card className="animate-result-in">
      {/* Sentence case, no tracking: DESIGN.md rules out uppercase kicker labels. */}
      <h2 className="mb-4 font-mono text-sm font-semibold text-muted-foreground">{title}</h2>
      {children}
    </Card>
  );
}

/**
 * Holds the main button, or the progress of a run, at the bottom of the screen, so it never has to
 * be scrolled to. Takes no room while it has nothing to show.
 */
export function ToolAction({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 border-t border-border bg-background px-1 pb-4 pt-3 empty:hidden">
      {children}
    </div>
  );
}
