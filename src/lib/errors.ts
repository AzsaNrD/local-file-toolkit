import { translate } from "./i18n";

export type ErrorCode =
  | "TOO_MANY_FILES"
  | "UNSUPPORTED_TYPE"
  | "CORRUPT_FILE"
  | "ENCRYPTED_PDF"
  | "INVALID_PAGE_RANGE"
  | "EMPTY_SELECTION"
  | "INVALID_INPUT"
  | "CONVERSION_FAILED"
  | "CAPABILITY_UNAVAILABLE"
  | "TIMEOUT"
  | "OUT_OF_MEMORY"
  | "UNKNOWN";

export interface AppError {
  code: ErrorCode;
  /** User-facing, plain language, no stack traces, no library names. */
  message: string;
  /** Developer detail, logged to console only, never rendered. */
  detail?: string;
}

function appError(code: ErrorCode, message: string, detail?: string): AppError {
  return { code, message, detail };
}

/**
 * Factories for every error code. Centralised here so the non-technical,
 * user-facing wording (PRD Section 7.3) is written once and reused by every
 * tool implementation instead of being restated per tool.
 */
export const errors = {
  tooManyFiles: (maxFiles: number, detail?: string): AppError =>
    appError(
      "TOO_MANY_FILES",
      translate("You can add up to {maxFiles} files at a time for this tool.", { maxFiles }),
      detail,
    ),
  unsupportedType: (detail?: string): AppError =>
    appError(
      "UNSUPPORTED_TYPE",
      translate("This file type is not supported by this tool."),
      detail,
    ),
  corruptFile: (detail?: string): AppError =>
    appError(
      "CORRUPT_FILE",
      translate("This file could not be read. It may be damaged or not a real file of this type."),
      detail,
    ),
  encryptedPdf: (detail?: string): AppError =>
    appError(
      "ENCRYPTED_PDF",
      translate("This PDF is password protected. Remove the password first (the Protect or unlock PDF tool can do it), then try again."),
      detail,
    ),
  invalidPageRange: (pageCount: number, detail?: string): AppError =>
    appError(
      "INVALID_PAGE_RANGE",
      translate("Check the page numbers. This document has {pageCount} pages.", { pageCount }),
      detail,
    ),
  emptySelection: (detail?: string): AppError =>
    appError(
      "EMPTY_SELECTION",
      translate("Select at least one page before continuing."),
      detail,
    ),
  /** For a setting the person can fix: the message says what to change. */
  invalidInput: (message: string, detail?: string): AppError =>
    appError("INVALID_INPUT", message, detail),
  conversionFailed: (detail?: string): AppError =>
    appError(
      "CONVERSION_FAILED",
      translate("The conversion did not finish. The file may use features we cannot handle."),
      detail,
    ),
  /** The OCR engine loads its own files first; a blocked one has nothing to do with the PDF. */
  engineFailed: (detail?: string): AppError =>
    appError(
      "CONVERSION_FAILED",
      translate("The text recognition engine could not start. Reload the page and try again. A download manager or blocker in the browser can also stop it."),
      detail,
    ),
  capabilityUnavailable: (message: string, detail?: string): AppError =>
    appError("CAPABILITY_UNAVAILABLE", message, detail),
  timeout: (detail?: string): AppError =>
    appError(
      "TIMEOUT",
      translate("This took too long and was stopped."),
      detail,
    ),
  outOfMemory: (detail?: string): AppError =>
    appError(
      "OUT_OF_MEMORY",
      translate("The browser ran out of memory on this file. Close other tabs and try again, or use a smaller file."),
      detail,
    ),
  /** The browser reports a file past its own size limit the same way as one that moved on disk. */
  unreadable: (detail?: string): AppError =>
    appError(
      "OUT_OF_MEMORY",
      translate("The browser could not read this file. It may be too large, or it was moved or changed after you added it."),
      detail,
    ),
  unknown: (detail?: string): AppError =>
    appError("UNKNOWN", translate("Something went wrong. Please try again."), detail),
};

/** The two ways a browser refuses to hold a file, as opposed to code failing on what is in it. */
function memoryError(value: unknown): AppError | null {
  if (!(value instanceof Error)) return null;
  if (value.name === "NotReadableError") return errors.unreadable(value.message);
  const refused = /allocation failed|out of memory|invalid (typed )?array( buffer)? length|invalid string length/i;
  return refused.test(value.message) ? errors.outOfMemory(value.message) : null;
}

function isAppError(value: unknown): value is AppError {
  return (
    typeof value === "object" &&
    value !== null &&
    // A browser's own DOMException has a code too, but a number.
    "code" in value &&
    typeof value.code === "string" &&
    "message" in value &&
    typeof (value as { message: unknown }).message === "string"
  );
}

/** Normalises any thrown value into an AppError, for a tool run's catch block. */
export function toAppError(value: unknown): AppError {
  if (isAppError(value)) return value;
  const memory = memoryError(value);
  if (memory) return memory;
  if (value instanceof Error) return errors.unknown(value.message);
  return errors.unknown(String(value));
}

/** For a PDF that fails to open when it is added: locked, too much for memory, or damaged. */
export function fromLoadError(value: unknown): AppError {
  const known = fromPdfJsError(value);
  return known.code === "UNKNOWN" ? errors.corruptFile(known.detail) : known;
}

/** pdf.js reports a locked file by name; a file it cannot parse at all is a damaged one. */
export function fromPdfJsError(value: unknown): AppError {
  const name = typeof value === "object" && value !== null && "name" in value ? String(value.name) : "";
  if (name === "PasswordException") return errors.encryptedPdf();
  if (name === "InvalidPDFException" || name === "FormatError") return errors.corruptFile(name);
  return toAppError(value);
}
