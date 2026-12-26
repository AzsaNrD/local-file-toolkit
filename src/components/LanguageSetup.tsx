"use client";

import { useEffect } from "react";
import { setLanguage } from "@/lib/i18n";

/**
 * Puts the language in place that the script in layout.tsx picked. Every page is built in English
 * and has to start that way, so the page stays hidden for that moment when the choice is Indonesian.
 */
export function LanguageSetup() {
  useEffect(() => {
    const root = document.documentElement;
    setLanguage(root.lang === "id" ? "id" : "en");
    // Two frames: the first one draws the page in the new language, still unseen.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => root.classList.remove("language-pending"));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return null;
}
