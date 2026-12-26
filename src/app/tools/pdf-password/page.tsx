"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { getToolBySlug } from "@/lib/tools";
import { runBatch } from "@/lib/batch";
import { splitExtension } from "@/lib/format";
import { convertOnServer } from "@/lib/convert-client";
import { ToolAction, ToolShell, ToolStep } from "@/components/ToolShell";
import { FileDropzone } from "@/components/FileDropzone";
import { FileList, type FileListItem } from "@/components/FileList";
import { CapabilityGate } from "@/components/CapabilityGate";
import { ProgressBar } from "@/components/ProgressBar";
import { ResultPanel } from "@/components/ResultPanel";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useToolRun } from "@/hooks/useToolRun";
import { useT } from "@/hooks/useT";

const tool = getToolBySlug("pdf-password")!;

type Action = "protect" | "unlock";

const MAX_NEW_PASSWORD_LENGTH = 32;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

export default function PdfPasswordPage() {
  const t = useT();
  const [items, setItems] = useState<FileListItem[]>([]);
  const [action, setAction] = useState<Action>("protect");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const run = useToolRun();

  function handleAccepted(files: File[]) {
    if (run.status === "error") run.reset();
    setItems((current) => [...current, ...files.map((file) => ({ id: crypto.randomUUID(), file }))]);
  }

  function handleRemove(id: string) {
    if (run.status === "error") run.reset();
    setItems((current) => current.filter((item) => item.id !== id));
  }

  const inputSizeBytes = items.reduce((sum, item) => sum + item.file.size, 0);

  // Inline checks shown next to the field, so the button never fails silently.
  let passwordError: string | undefined;
  let confirmError: string | undefined;
  if (action === "protect") {
    if (password.length > MAX_NEW_PASSWORD_LENGTH) {
      passwordError = t("Use {max} characters or fewer.", { max: MAX_NEW_PASSWORD_LENGTH });
    } else if (!PRINTABLE_ASCII.test(password)) {
      passwordError = t("Use letters, numbers, and common symbols only.");
    }
    if (confirm.length > 0 && confirm !== password) confirmError = t("The passwords do not match.");
  }
  const passwordReady =
    password.length > 0 &&
    !passwordError &&
    (action === "unlock" || (confirm === password && confirm.length > 0));
  const canRun = items.length > 0 && passwordReady;

  async function handleRun() {
    await run.run((setProgress, signal) => {
      return runBatch(
        items.map((item) => item.file),
        (file) =>
          convertOnServer({
            url: "/api/convert/pdf-password",
            file,
            fields: { action, password },
            mimeType: "application/pdf",
            fallbackName: `${splitExtension(file.name).base}-${action === "protect" ? "protected" : "unlocked"}.pdf`,
            signal,
          }),
        setProgress,
      );
    });
  }

  function handleReset() {
    setItems([]);
    setPassword("");
    setConfirm("");
    run.reset();
  }

  if (run.status === "success") {
    return (
      <ToolShell tool={tool}>
        <ToolStep title={t("Result")}>
          <ResultPanel
            outputs={run.outputs}
            elapsedMs={run.elapsedMs}
            inputSizeBytes={inputSizeBytes}
            zipFilename={action === "protect" ? "protected-pdfs.zip" : "unlocked-pdfs.zip"}
            onEdit={run.reset}
            onReset={handleReset}
          />
        </ToolStep>
      </ToolShell>
    );
  }

  const running = run.status === "running";

  return (
    <ToolShell tool={tool} error={run.status === "error" ? run.error : null}>
      <CapabilityGate capability="ghostscript">
        <ToolStep title={t("Files")}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                {t("This tool sends the file to the local converter running on this computer. It does not leave your machine.")}
              </p>
            </div>
            <FileDropzone
              accept={tool.accept}
              multiple={tool.multiple}
              maxFiles={tool.maxFiles}
              currentCount={items.length}
              onAccepted={handleAccepted}
              disabled={running}
            />
            <FileList
              items={items}
              onRemove={handleRemove}
              onClearAll={() => {
                run.reset();
                setItems([]);
              }}
              disabled={running}
            />
          </div>
        </ToolStep>

        {items.length > 0 && (
          <ToolStep title={t("Password")}>
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2" disabled={running}>
                <legend className="mb-1 text-sm font-medium text-foreground">{t("What to do")}</legend>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input
                    type="radio"
                    name="password-action"
                    checked={action === "protect"}
                    onChange={() => setAction("protect")}
                    className="h-4 w-4 accent-accent"
                  />
                  {t("Add a password")}
                </label>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input
                    type="radio"
                    name="password-action"
                    checked={action === "unlock"}
                    onChange={() => setAction("unlock")}
                    className="h-4 w-4 accent-accent"
                  />
                  {t("Remove a password I know")}
                </label>
              </fieldset>

              <Input
                label={action === "protect" ? t("New password") : t("Current password")}
                type={showPassword ? "text" : "password"}
                autoComplete={action === "protect" ? "new-password" : "current-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                error={passwordError}
                hint={
                  action === "protect"
                    ? t("Up to {max} characters. Anyone opening the file will need it.", { max: MAX_NEW_PASSWORD_LENGTH })
                    : undefined
                }
                disabled={running}
              />
              {action === "protect" && (
                <Input
                  label={t("Repeat the password")}
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  error={confirmError}
                  disabled={running}
                />
              )}
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={showPassword}
                  onChange={(event) => setShowPassword(event.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                {t("Show password")}
              </label>

              <p className="text-sm text-muted-foreground">
                {action === "protect"
                  ? t("Uses 128-bit RC4, the strongest encryption Ghostscript writes. It keeps casual readers out; for very sensitive files, use a tool that offers AES-256.")
                  : t("The file is rewritten without a password. Any digital signature it carried will no longer be valid. Nothing is remembered: the password is used once and discarded.")}
              </p>
            </div>
          </ToolStep>
        )}

        <ToolAction>
          {running ? (
            <ProgressBar progress={run.progress} label={t("Working on one PDF at a time...")} detail={run.detail} onCancel={run.cancel} />
          ) : (
            items.length > 0 && (
              <Button type="button" disabled={!canRun} hint={action === "protect" ? t("Enter the same password in both boxes.") : t("Enter the password.")} onClick={handleRun} className="self-start">
                {action === "protect"
                  ? t("Protect {itemsCount} file{s}", { itemsCount: items.length, s: items.length === 1 ? "" : "s" })
                  : t("Unlock {itemsCount} file{s}", { itemsCount: items.length, s: items.length === 1 ? "" : "s" })}
              </Button>
            )
          )}
        </ToolAction>
      </CapabilityGate>
    </ToolShell>
  );
}
