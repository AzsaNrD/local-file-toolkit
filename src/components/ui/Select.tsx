import { forwardRef, useId } from "react";
import type { SelectHTMLAttributes } from "react";
import { useT } from "@/hooks/useT";
import type { Msg } from "@/lib/i18n";

export interface SelectOption {
  value: string;
  /** Text from msg() is translated here; anything else is shown as it is. */
  label: string | Msg;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: SelectOption[];
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, id, className = "", ...props },
  ref,
) {
  const t = useT();
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={selectId} className="text-sm font-medium text-foreground">
          {label}
        </label>
      )}
      <select
        ref={ref}
        id={selectId}
        className={`h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-foreground focus-ring focus-visible:border-accent disabled:opacity-50 disabled:pointer-events-none ${className}`}
        {...props}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.label as Msg)}
          </option>
        ))}
      </select>
    </div>
  );
});
