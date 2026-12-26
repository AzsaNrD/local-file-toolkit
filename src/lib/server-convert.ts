import { spawn } from "node:child_process";
import path from "node:path";
import { NextResponse } from "next/server";
import type { AppError, ErrorCode } from "@/lib/errors";
import type { Message } from "@/lib/i18n";

/** Shared between the two server-conversion routes (office-to-pdf, compress-pdf). */

/** Keeps only alphanumerics and a leading dot, e.g. "../../evil.DOCX" -> ".docx". */
export function sanitizeExtension(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return ext.replace(/[^a-z0-9.]/g, "");
}

/** A safe Content-Disposition filename derived from the user's own name. */
export function safeDownloadBasename(originalName: string): string {
  return (
    path.basename(originalName, path.extname(originalName)).replace(/[^a-zA-Z0-9 _-]/g, "_") ||
    "converted"
  );
}

/** Always English. The page looks the sentence up and shows it in the chosen language. */
export function errorResponse(status: number, code: ErrorCode, message: Message): NextResponse {
  return NextResponse.json({ code, message } satisfies AppError, { status });
}

/** More time for a larger file. The person can press Cancel at any point. */
export function timeoutFor(usualMs: number, sizeBytes: number, usualMB: number): number {
  return Math.round(usualMs * Math.max(1, sizeBytes / (usualMB * 1024 * 1024)));
}

/**
 * A `file://` URI needs forward slashes, and on Windows a third slash after
 * the scheme to separate it from the drive letter ("file:///C:/foo"); a
 * POSIX path is already absolute with one leading slash, so it only needs
 * two. Building this by hand (`file://${windowsPath}`) produces a URI
 * LibreOffice's own bootstrap silently rejects.
 */
export function toFileUri(absolutePath: string): string {
  const normalized = absolutePath.replace(/\\/g, "/");
  return normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
}

export interface ProcessOutcome {
  /** "timeout" also covers a request the person cancelled: nobody is left to read the answer. */
  status: "ok" | "timeout";
  output: string;
}

const MAX_CAPTURE_BYTES = 64 * 1024;

/**
 * Runs a converter to the end, or stops it when it takes too long or the request is cancelled.
 * PRD 12.5's caution generalised: a converter can exit 0 without writing real output, so callers
 * check for the output file themselves. What it printed is returned because Ghostscript also exits
 * 0 on a wrong password, and only its messages tell; the text is capped so it cannot grow memory.
 */
export function runProcess(
  binary: string,
  args: string[],
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ProcessOutcome> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ status: "timeout", output: "" });
      return;
    }
    let output = "";
    // PRD 12.6: argument array, never a shell string.
    const child = spawn(binary, args, { windowsHide: true });
    const capture = (chunk: Buffer) => {
      if (output.length < MAX_CAPTURE_BYTES) output += chunk.toString("utf8");
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);

    // Only the first call counts; the process may still report its own exit after being stopped.
    const finish = (status: "ok" | "timeout") => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve({ status, output });
    };
    const stop = () => {
      child.kill();
      finish("timeout");
    };
    const timer = setTimeout(stop, timeoutMs);
    signal.addEventListener("abort", stop);
    child.on("close", () => finish("ok"));
    child.on("error", () => finish("ok"));
  });
}
