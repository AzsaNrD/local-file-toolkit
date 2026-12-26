"use client";

import { GROUP_LABELS, GROUP_ORDER, type GroupFilterValue } from "@/lib/categories";
import { useT } from "@/hooks/useT";
import { msg, type Msg } from "@/lib/i18n";

export interface GroupFilterProps {
  value: GroupFilterValue;
  onChange: (value: GroupFilterValue) => void;
  /** Tool count per option, shown next to each label. */
  counts: Record<GroupFilterValue, number>;
}

const OPTIONS: { value: GroupFilterValue; label: Msg }[] = [
  { value: "all", label: msg("All") },
  ...GROUP_ORDER.map((group) => ({ value: group, label: GROUP_LABELS[group] })),
];

/**
 * Narrows the home page to one group. These are toggle buttons (aria-pressed), not ARIA tabs: they
 * swap which rows are visible on one page rather than switching between separate panels, so each
 * stays a normal Tab stop.
 */
export function GroupFilter({ value, onChange, counts }: GroupFilterProps) {
  const t = useT();
  return (
    <div role="group" aria-label={t("Filter tools by group")} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:p-0">
      {OPTIONS.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={(event) => {
              // On a phone the options are one row that slides sideways.
              event.currentTarget.scrollIntoView({ block: "nearest", inline: "center" });
              onChange(option.value);
            }}
            className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-[color,background-color,border-color,box-shadow] duration-150 focus-ring ${
              selected
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border-strong bg-surface text-foreground hover:border-accent hover:text-accent"
            }`}
          >
            {t(option.label)}
            <span className="font-mono tabular-nums opacity-80">{counts[option.value]}</span>
          </button>
        );
      })}
    </div>
  );
}
