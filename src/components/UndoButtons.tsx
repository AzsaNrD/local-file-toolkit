import { Redo2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useT } from "@/hooks/useT";

export interface UndoButtonsProps {
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
  disabled?: boolean;
}

export function UndoButtons({ history, disabled }: UndoButtonsProps) {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled || !history.canUndo}
        aria-keyshortcuts="Control+Z Meta+Z"
        onClick={history.undo}
      >
        <Undo2 aria-hidden="true" className="h-4 w-4" />
        <span className="max-sm:sr-only">{t("Undo")}</span>
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled || !history.canRedo}
        aria-keyshortcuts="Control+Shift+Z Control+Y Meta+Shift+Z"
        onClick={history.redo}
      >
        <Redo2 aria-hidden="true" className="h-4 w-4" />
        <span className="max-sm:sr-only">{t("Redo")}</span>
      </Button>
    </div>
  );
}
