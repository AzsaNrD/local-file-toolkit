"use client";

import { useRef } from "react";
import { ExternalLink, Star, X } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/Button";
import { useT } from "@/hooks/useT";

/** The one place to change when the support page moves. The text here never names the service. */
const SUPPORT_URL = "https://tako.id/azsa_nrd";
const GITHUB_URL = "https://github.com/AzsaNrD/local-file-toolkit";

/** A warm drink as a thank-you. It steams while the control around it is pointed at. */
function Cup({ className }: { className: string }) {
  const resting = "transition-opacity duration-150 group-hover/support:opacity-0 group-focus-visible/support:opacity-0";
  const raised = "opacity-0 transition-opacity duration-150 group-hover/support:opacity-100 group-focus-visible/support:opacity-100";
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M4 10.5h13V16a4.5 4.5 0 0 1-4.5 4.5h-4A4.5 4.5 0 0 1 4 16z" />
      <path d="M17 12h1.25a2.75 2.75 0 0 1 0 5.5H16.8" />
      <path d="M8.25 7.5V6M12.75 7.5V6" className={resting} />
      <path d="M8.25 7.5c-1.3-1.6 1.3-2.9 0-5M12.75 7.5c-1.3-1.6 1.3-2.9 0-5" className={raised} />
    </svg>
  );
}

/** A way to thank the maker. It waits to be opened and loads nothing from either site. */
export function SupportMenu({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const close = () => dialogRef.current?.close();

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        aria-label={compact ? t("Support this toolkit") : undefined}
        title={compact ? t("Support this toolkit") : undefined}
        onClick={() => dialogRef.current?.showModal()}
        className={`group/support ${className}`}
      >
        <Cup className="h-5 w-5 shrink-0 text-accent" />
        {!compact && t("Support")}
      </Button>

      {/* A native dialog keeps focus inside, closes on Escape, and gives focus back to the button. */}
      <dialog
        ref={dialogRef}
        aria-label={t("Support this toolkit")}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        className="motion-dialog m-auto w-96 max-w-[calc(100vw-2rem)] rounded-lg border border-border-strong bg-surface p-0 text-left text-foreground backdrop:bg-black/60"
      >
        <div className="group/support relative flex flex-col gap-5 p-6">
          <button
            type="button"
            aria-label={t("Close")}
            onClick={close}
            className="absolute right-2 top-2 inline-flex h-11 w-11 items-center justify-center rounded-md text-foreground hover:bg-muted hover:text-accent focus-ring"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
          <Cup className="h-20 w-20 text-accent" />
          <div className="flex flex-col gap-2">
            <h2 className="font-mono text-lg font-semibold">{t("Did it save you some time?")}</h2>
            <p className="text-sm">
              {t("This toolkit is free, with no ads and no account. If you want to say thanks, you can send its maker a small gift. A star on GitHub costs nothing and helps too.")}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <a href={SUPPORT_URL} target="_blank" rel="noreferrer" onClick={close} className={buttonClasses("primary", "md")}>
              {t("Send a gift")}
              <ExternalLink aria-hidden="true" className="h-4 w-4" />
            </a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" onClick={close} className={buttonClasses("secondary", "md")}>
              <Star aria-hidden="true" className="h-4 w-4" />
              {t("Star it on GitHub")}
            </a>
          </div>
          <p className="text-xs text-muted-foreground">{t("Both links open in your browser. Your files stay on this computer.")}</p>
        </div>
      </dialog>
    </>
  );
}
