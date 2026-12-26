"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { UploadCloud } from "lucide-react";
import { takeHandoff } from "@/lib/handoff";
import { recordRecent } from "@/hooks/useToolShortcuts";
import { usePathname } from "next/navigation";
import { useT } from "@/hooks/useT";
import { translate } from "@/lib/i18n";

export interface FileDropzoneProps {
  accept: Record<string, string[]>;
  multiple: boolean;
  maxFiles: number;
  /** How many files the caller already holds, so a fresh drop can top up to maxFiles. */
  currentCount: number;
  onAccepted: (files: File[]) => void;
  disabled?: boolean;
  /** Appended to the message when a file is rejected for its type, e.g. pointing at another tool. */
  unsupportedTypeHint?: string;
}

function describeRejection(rejection: FileRejection, unsupportedTypeHint?: string): string {
  const reasons = rejection.errors.map((error) => {
    switch (error.code) {
      case "file-invalid-type":
        return unsupportedTypeHint
          ? `${translate("unsupported file type")}. ${unsupportedTypeHint}`
          : translate("unsupported file type");
      case "too-many-files":
        return translate("too many files at once");
      default:
        return error.message;
    }
  });
  return `${rejection.file.name}: ${reasons.join(", ")}`;
}

export function FileDropzone({
  accept,
  multiple,
  maxFiles,
  currentCount,
  onAccepted: passOn,
  disabled,
  unsupportedTypeHint,
}: FileDropzoneProps) {
  const t = useT();
  const pathname = usePathname();
  const onAccepted = useCallback(
    (files: File[]) => {
      if (pathname.startsWith("/tools/")) recordRecent(pathname.split("/")[2]);
      passOn(files);
    },
    [pathname, passOn],
  );
  const [error, setError] = useState<string | null>(null);

  const onDrop = useCallback(
    (accepted: File[], rejections: FileRejection[]) => {
      if (rejections.length > 0) {
        setError(rejections.map((r) => describeRejection(r, unsupportedTypeHint)).join("; "));
      } else {
        setError(null);
      }

      if (accepted.length === 0) return;

      const room = multiple ? Math.max(0, maxFiles - currentCount) : 1;
      if (room <= 0) {
        setError(translate("You already have the maximum of {maxFiles} files for this tool.", { maxFiles }));
        return;
      }

      const toAdd = accepted.slice(0, room);
      if (toAdd.length < accepted.length) {
        setError(
          translate("Only added {added} of {total} files: the limit for this tool is {maxFiles}.", { added: toAdd.length, total: accepted.length, maxFiles }),
        );
      }
      onAccepted(toAdd);
    },
    [multiple, maxFiles, currentCount, onAccepted, unsupportedTypeHint],
  );

  // Files sent here from another tool's result ("Use in another tool") arrive as if dropped.
  // Read once on mount; the latest onDrop is reached through a ref so this never re-runs.
  const onDropRef = useRef(onDrop);
  useEffect(() => {
    onDropRef.current = onDrop;
  });
  useEffect(() => {
    if (disabled) return;
    const files = takeHandoff(accept);
    if (files.length > 0) onDropRef.current(files, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally once, on mount
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept,
    multiple,
    maxFiles: multiple ? maxFiles : 1,
    disabled,
    onDrop,
  });

  const acceptsImages = Object.keys(accept).some((type) => type.startsWith("image/"));

  const handlePastedFiles = useCallback(
    (files: File[]) => {
      setError(null);
      const room = multiple ? Math.max(0, maxFiles - currentCount) : 1;
      if (room <= 0) {
        setError(translate("You already have the maximum of {maxFiles} files for this tool.", { maxFiles }));
        return;
      }

      const toAdd = files.slice(0, room);
      if (toAdd.length < files.length) {
        setError(translate("Only added {added} of {total} files: the limit for this tool is {maxFiles}.", { added: toAdd.length, total: files.length, maxFiles }));
      }
      onAccepted(toAdd);
    },
    [multiple, maxFiles, currentCount, onAccepted],
  );

  // PRD 10.3 (SHOULD): pasting a copied/screenshotted image should work like
  // a drop, not just drag-and-drop. Listens on the window rather than the
  // dropzone element so Ctrl+V works without first clicking into the zone.
  useEffect(() => {
    if (disabled || !acceptsImages) return;
    function handleWindowPaste(event: ClipboardEvent) {
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (files.length === 0) return;
      event.preventDefault();
      handlePastedFiles(files);
    }
    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [disabled, acceptsImages, handlePastedFiles]);

  const extensions = Object.values(accept).flat().join(", ");
  // Once there is a file, the drop area steps back to one line so the work gets the room.
  const small = currentCount > 0;

  return (
    <div className="flex flex-col gap-2">
      <div
        {...getRootProps({ role: "button" })}
        className={`flex cursor-pointer items-center justify-center rounded-md border-dashed text-center transition-colors duration-150 focus-ring ${
          small ? "min-h-11 gap-2 border px-3 py-2" : "flex-col gap-2 border-2 px-6 py-14"
        } ${
          isDragActive ? "border-accent bg-accent/10 shadow-glow" : "border-border-strong bg-surface"
        } ${disabled ? "pointer-events-none opacity-50" : ""}`}
      >
        <input {...getInputProps()} />
        <UploadCloud
          aria-hidden="true"
          className={`shrink-0 ${small ? "h-4 w-4" : "h-8 w-8"} ${isDragActive ? "text-accent" : "text-muted-foreground"}`}
        />
        {small ? (
          <p className="text-sm font-medium text-foreground">{multiple ? t("Add more files") : t("Choose another file")}</p>
        ) : (
          <>
            <p className="text-sm font-medium text-foreground">
              {acceptsImages ? t("Drag files here, click to browse, or paste an image") : t("Drag files here, click to browse")}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("Accepted:")}{" "}{extensions || t("any file type")}
              {multiple ? " · " + t("up to {maxFiles} files", { maxFiles }) : ""}
            </p>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
