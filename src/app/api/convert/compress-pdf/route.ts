import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { detectGhostscriptCapability } from "@/lib/ghostscript";
import { compressAtLevel, compressToTarget, type CompressionLevel } from "@/lib/pdf-compress";
import { errorResponse, safeDownloadBasename, timeoutFor } from "@/lib/server-convert";

// Not in the PRD (Section 15 lists PDF compression as deferred future work,
// needing "a second external binary" after the LibreOffice pattern is
// proven). Added as a v1.1 extension at the project owner's request,
// following that exact same capability-gated server-tool pattern.
export const runtime = "nodejs";
export const maxDuration = 300;

// Waiting times below are for files up to this size; larger ones get more time in proportion.
const USUAL_FILE_MB = 100;
const TIMEOUT_MS = 120_000;
// A size target takes several passes over the file.
const TARGET_TIMEOUT_MS = 300_000;

const VALID_LEVELS: CompressionLevel[] = ["screen", "ebook", "printer"];

const fileMetaSchema = z.object({
  name: z.string().min(1).regex(/\.pdf$/i, "must be a .pdf file"),
  size: z.number().positive(),
});

export async function POST(request: Request) {
  let tmpDir: string | null = null;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const levelField = formData.get("level");
    const level: CompressionLevel = VALID_LEVELS.includes(levelField as CompressionLevel)
      ? (levelField as CompressionLevel)
      : "ebook";
    const targetField = Number(formData.get("targetBytes"));
    const targetBytes = Number.isFinite(targetField) && targetField > 0 ? targetField : null;

    if (!(file instanceof File)) {
      return errorResponse(400, "UNSUPPORTED_TYPE", "No file was uploaded.");
    }

    const parsedMeta = fileMetaSchema.safeParse({ name: file.name, size: file.size });
    if (!parsedMeta.success) {
      return errorResponse(400, "UNSUPPORTED_TYPE", "This tool only accepts PDF files.");
    }

    const ghostscript = await detectGhostscriptCapability();
    if (!ghostscript.available || !ghostscript.path) {
      return errorResponse(
        503,
        "CAPABILITY_UNAVAILABLE",
        "Ghostscript is not installed on this computer, so PDF compression is turned off.",
      );
    }

    tmpDir = await mkdtemp(path.join(os.tmpdir(), "local-file-toolkit-"));
    // Fixed, sanitised on-disk names only (PRD 9.2 step 4's rule, applied
    // here too): the user's original filename never touches the filesystem.
    const inputPath = path.join(tmpDir, "input.pdf");
    const original = Buffer.from(await file.arrayBuffer());
    await writeFile(inputPath, original);

    const respond = (bytes: Buffer, note: "" | "unchanged" | "above-target") =>
      new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safeDownloadBasename(file.name)}-compressed.pdf"`,
          // The page tells the person about both, so a missed target never passes for a success.
          "X-Compress-Note": note,
        },
      });

    if (targetBytes !== null && original.byteLength <= targetBytes) return respond(original, "unchanged");

    const timeoutMs = timeoutFor(targetBytes === null ? TIMEOUT_MS : TARGET_TIMEOUT_MS, file.size, USUAL_FILE_MB);
    const result =
      targetBytes === null
        ? await compressAtLevel(ghostscript.path, inputPath, tmpDir, level, timeoutMs, request.signal)
        : await compressToTarget(ghostscript.path, inputPath, tmpDir, targetBytes, timeoutMs, request.signal);

    if (result === "timeout") {
      return errorResponse(504, "TIMEOUT", "This took too long and was stopped.");
    }
    if (result === "failed") {
      return errorResponse(
        422,
        "CONVERSION_FAILED",
        "The compression did not finish. The file may use features we cannot handle.",
      );
    }
    // Rewriting an already lean PDF can make it larger; the original is the better result then.
    if (result.size >= original.byteLength) {
      return respond(original, targetBytes === null ? "unchanged" : "above-target");
    }
    return respond(await readFile(result.path), targetBytes !== null && result.size > targetBytes ? "above-target" : "");
  } catch {
    return errorResponse(500, "UNKNOWN", "Something went wrong. Please try again.");
  } finally {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
