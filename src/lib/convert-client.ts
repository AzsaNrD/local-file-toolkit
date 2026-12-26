import { errors, toAppError, type AppError } from "./errors";
import { translateServerText } from "./i18n";
import type { OutputFile } from "./types";

export type ConvertResult =
  | { ok: true; output: OutputFile; headers: Headers }
  | { ok: false; error: AppError };

export interface ConvertRequest {
  /** Route on this app's own local server. */
  url: string;
  file: File;
  fields?: Record<string, string>;
  mimeType: string;
  /** Used when the server does not name the file. */
  fallbackName: string;
  /** Aborting closes the connection, which tells the server to stop the converter. */
  signal: AbortSignal;
}

/** Sends one file to a conversion route on the local server and collects what comes back. */
export async function convertOnServer(request: ConvertRequest): Promise<ConvertResult> {
  try {
    const formData = new FormData();
    formData.append("file", request.file);
    for (const [name, value] of Object.entries(request.fields ?? {})) formData.append(name, value);
    const response = await fetch(request.url, { method: "POST", body: formData, signal: request.signal });

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      return {
        ok: false,
        error: body?.code ? { ...(body as AppError), message: translateServerText(body.message) } : errors.conversionFailed(`HTTP ${response.status}`),
      };
    }

    const blob = await response.blob();
    const match = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "");
    return {
      ok: true,
      headers: response.headers,
      output: {
        name: match?.[1] ?? request.fallbackName,
        blob,
        sizeBytes: blob.size,
        mimeType: request.mimeType,
      },
    };
  } catch (thrown) {
    return { ok: false, error: toAppError(thrown) };
  }
}
