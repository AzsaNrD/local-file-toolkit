"use client";

import { Button } from "@/components/ui/Button";
import { useLanguage } from "@/hooks/useT";
import { LANGUAGE_COOKIE, setLanguage } from "@/lib/i18n";

const ONE_YEAR = 365 * 24 * 60 * 60;

/** Both languages are on the button, so it can be found by someone who reads only one of them. */
export function LanguageSwitch() {
  const language = useLanguage();
  const next = language === "en" ? "id" : "en";

  function toggle() {
    setLanguage(next);
    document.documentElement.lang = next;
    document.cookie = `${LANGUAGE_COOKIE}=${next}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax`;
  }

  const code = (value: typeof language) => (
    <span className={value === language ? "font-semibold text-accent" : "text-muted-foreground"}>{value.toUpperCase()}</span>
  );
  // Named in the language it switches to, for the person who needs it.
  const label = next === "id" ? "EN / ID: ganti ke Bahasa Indonesia" : "EN / ID: switch to English";
  return (
    <Button type="button" variant="ghost" size="sm" lang={next} aria-label={label} title={label} onClick={toggle} className="px-2 font-mono text-xs">
      <span aria-hidden="true" className="flex gap-1">
        {code("en")}
        <span className="text-muted-foreground">/</span>
        {code("id")}
      </span>
    </Button>
  );
}
