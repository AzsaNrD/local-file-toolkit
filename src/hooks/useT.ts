"use client";

import { useSyncExternalStore } from "react";
import { getLanguage, onLanguageChange, translatorFor, type Language, type Translate } from "@/lib/i18n";

/** Pages are built in English, so the first render has to be English too; the choice follows it. */
export function useLanguage(): Language {
  return useSyncExternalStore(onLanguageChange, getLanguage, () => "en");
}

/** The function that puts text in the chosen language. The component redraws when it changes. */
export function useT(): Translate {
  return translatorFor(useLanguage());
}
