import { stat } from "node:fs/promises";
import path from "node:path";
import { runProcess } from "@/lib/server-convert";

/** Server only: drives Ghostscript for the Compress PDF tool. */

export type CompressionLevel = "screen" | "ebook" | "printer";

const BASE_ARGS = ["-sDEVICE=pdfwrite", "-dSAFER", "-dCompatibilityLevel=1.4", "-dNOPAUSE", "-dBATCH", "-dQUIET"];

export interface CompressAttempt {
  path: string;
  size: number;
}

async function attempt(
  binary: string,
  args: string[],
  outputPath: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CompressAttempt | "timeout" | "failed"> {
  const outcome = await runProcess(binary, [...BASE_ARGS, `-sOutputFile=${outputPath}`, ...args], timeoutMs, signal);
  if (outcome.status === "timeout") return "timeout";
  // Ghostscript can exit normally without writing anything on a malformed file.
  const size = await stat(outputPath).then((info) => info.size, () => 0);
  return size > 0 ? { path: outputPath, size } : "failed";
}

export function compressAtLevel(
  binary: string,
  inputPath: string,
  workDir: string,
  level: CompressionLevel,
  timeoutMs: number,
  signal: AbortSignal,
) {
  const outputPath = path.join(workDir, "output.pdf");
  return attempt(binary, [`-dPDFSETTINGS=/${level}`, inputPath], outputPath, timeoutMs, signal);
}

/** Picture quality from best to smallest: resolution, and how hard JPEG compresses (higher is harder). */
const STEPS = [
  { dpi: 300, qFactor: 0.25 },
  { dpi: 220, qFactor: 0.4 },
  { dpi: 170, qFactor: 0.6 },
  { dpi: 130, qFactor: 0.76 },
  { dpi: 100, qFactor: 0.9 },
  { dpi: 80, qFactor: 1.2 },
  { dpi: 60, qFactor: 1.6 },
  { dpi: 45, qFactor: 2.4 },
];

function stepArgs({ dpi, qFactor }: (typeof STEPS)[number], inputPath: string): string[] {
  const jpeg = `<< /QFactor ${qFactor} /Blend 1 /HSamples [2 1 1 2] /VSamples [2 1 1 2] >>`;
  return [
    "-dPDFSETTINGS=/ebook",
    ...["Color", "Gray"].flatMap((kind) => [
      `-dDownsample${kind}Images=true`,
      `-d${kind}ImageDownsampleThreshold=1.0`,
      `-d${kind}ImageResolution=${dpi}`,
      `-dAutoFilter${kind}Images=false`,
      `-d${kind}ImageFilter=/DCTEncode`,
    ]),
    // One-bit scans turn to mush long before photos do, so they keep more dots.
    `-dMonoImageResolution=${Math.max(150, dpi * 2)}`,
    "-c",
    `<< /ColorImageDict ${jpeg} /GrayImageDict ${jpeg} >> setdistillerparams`,
    "-f",
    inputPath,
  ];
}

/**
 * Looks for the best picture quality that fits in `targetBytes`, halving the list of steps each
 * time. When even the last step is too big, or time runs out, the smallest result so far is returned.
 */
export async function compressToTarget(
  binary: string,
  inputPath: string,
  workDir: string,
  targetBytes: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CompressAttempt | "timeout" | "failed"> {
  const deadline = Date.now() + timeoutMs;
  let fits: CompressAttempt | null = null;
  let smallest: CompressAttempt | null = null;
  let low = 0;
  let high = STEPS.length - 1;
  let last: "timeout" | "failed" = "failed";

  while (low <= high) {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || signal.aborted) {
      last = "timeout";
      break;
    }
    const middle = Math.floor((low + high) / 2);
    const outputPath = path.join(workDir, `step-${middle}.pdf`);
    const result = await attempt(binary, stepArgs(STEPS[middle], inputPath), outputPath, remaining, signal);
    if (typeof result === "string") {
      last = result;
      break;
    }
    if (!smallest || result.size < smallest.size) smallest = result;
    if (result.size <= targetBytes) {
      fits = result;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return fits ?? smallest ?? last;
}
