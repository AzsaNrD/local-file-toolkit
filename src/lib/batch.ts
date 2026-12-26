import { toast } from "sonner";
import { errors, type AppError } from "./errors";
import { translate } from "./i18n";
import type { OutputFile } from "./types";

export type FileResult = { ok: true; output: OutputFile } | { ok: false; error: AppError };

/**
 * Runs one file at a time (converters and page rendering are too heavy to overlap). A file that
 * fails is reported by name and the rest carry on; only a batch with no result at all is an error.
 */
export async function runBatch(
  files: File[],
  work: (file: File, onProgress: (done: number, total: number) => void) => Promise<FileResult>,
  setProgress: (progress: number | null, detail?: string) => void,
): Promise<OutputFile[]> {
  const outputs: OutputFile[] = [];
  const failures: { name: string; error: AppError }[] = [];
  const count = files.length;

  for (const [index, file] of files.entries()) {
    setProgress(
      count === 1 ? null : (index / count) * 100,
      count === 1 ? file.name : `${translate("File {number} of {count}", { number: index + 1, count })} · ${file.name}`,
    );
    const result = await work(file, (done, total) => setProgress(((index + done / total) / count) * 100));
    if (result.ok) outputs.push(result.output);
    else failures.push({ name: file.name, error: result.error });
    setProgress(((index + 1) / count) * 100);
  }

  if (outputs.length === 0) {
    if (failures.length === 1) throw failures[0].error;
    for (const { name, error } of failures) toast.error(`${name}: ${error.message}`);
    throw errors.conversionFailed("every file in the batch failed");
  }
  for (const { name, error } of failures) toast.error(`${name}: ${error.message}`);
  return outputs;
}
