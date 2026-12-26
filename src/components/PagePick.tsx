"use client";

import { Check, Trash2, ZoomIn } from "lucide-react";
import { PageThumbnailGrid } from "@/components/PageThumbnailGrid";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { PagePick, PickMeaning } from "@/hooks/usePagePick";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

const MEANINGS: { value: PickMeaning; label: Msg }[] = [
  { value: "keep", label: msg("Keep them, delete the rest") },
  { value: "delete", label: msg("Delete them, keep the rest") },
];

export function PagePickFields({ pick, pageCount, disabled }: { pick: PagePick; pageCount: number; disabled?: boolean }) {
  const t = useT();
  const count = pick.kept.length;
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-1 text-sm font-medium text-foreground">{t("Pages you click")}</legend>
        {MEANINGS.map(({ value, label }) => (
          <label key={value} className="flex min-h-6 items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="page-pick-meaning"
              checked={pick.meaning === value}
              onChange={() => pick.setMeaning(value)}
              className="h-4 w-4 accent-accent"
            />
            {t(label)}
          </label>
        ))}
      </fieldset>
      <Input
        label={pick.meaning === "keep" ? t("Pages to keep") : t("Pages to delete")}
        placeholder="1-3,7,9-11"
        value={pick.text}
        onChange={(event) => pick.type(event.target.value)}
        hint={t("This document has {pageCount} pages. Click a page to mark it, or type the numbers.", { pageCount })}
        error={pick.error}
        disabled={disabled}
      />
      {pick.pages.size > 0 &&
        !pick.error &&
        (count === 0 ? (
          <p className="text-sm text-danger">{t("Mark fewer pages: at least one page must stay in the document.")}</p>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {t("The new PDF has {count} of {pageCount} pages.", { count, pageCount })}
          </p>
        ))}
    </div>
  );
}

export function PagePickGrid({
  pick,
  thumbnails,
  onZoom,
  disabled,
}: {
  pick: PagePick;
  thumbnails: string[];
  onZoom?: (page: number) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const keeping = pick.meaning === "keep";
  const Icon = keeping ? Check : Trash2;
  return (
    <PageThumbnailGrid
      items={thumbnails.map((dataUrl, i) => ({ key: i + 1, dataUrl }))}
      isSelected={(page) => pick.pages.has(page)}
      onSelect={pick.toggle}
      selectedTone={keeping ? "accent" : "danger"}
      isFaded={(page) => keeping && pick.pages.size > 0 && !pick.pages.has(page)}
      disabled={disabled}
      renderBadge={(page) =>
        pick.pages.has(page) ? (
          <span className={`rounded-full p-1 ${keeping ? "bg-accent text-accent-foreground" : "bg-danger text-danger-foreground"}`}>
            <Icon aria-hidden="true" className="h-3 w-3" />
          </span>
        ) : null
      }
      renderActions={
        onZoom &&
        ((page) => (
          <Button type="button" variant="ghost" size="sm" aria-label={t("Enlarge page {page}", { page })} onClick={() => onZoom(page)} className="w-11 px-0">
            <ZoomIn aria-hidden="true" className="h-4 w-4" />
          </Button>
        ))
      }
    />
  );
}
