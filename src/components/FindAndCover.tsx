"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatPageRange } from "@/lib/parse-page-range";
import type { TextMatches } from "@/lib/pdf/find-text";
import { useT } from "@/hooks/useT";
import { translate } from "@/lib/i18n";

export interface FindAndCoverProps {
  file: File;
  disabled?: boolean;
  onFound: (boxes: TextMatches["boxes"]) => void;
}

function describe(query: string, matches: TextMatches): string {
  const pages = Object.keys(matches.boxes).map(Number);
  const found =
    matches.matchCount === 0
      ? translate("\"{query}\" was not found.", { query })
      : translate("Covered {matchCount} match{s} on page{s2} {pages}. Look at each one before you redact.", { matchCount: matches.matchCount, s: matches.matchCount === 1 ? "" : "es", s2: pages.length === 1 ? "" : "s", pages: formatPageRange(pages) });
  if (matches.pagesWithoutText.length === 0) return found;
  const one = matches.pagesWithoutText.length === 1;
  const missed = formatPageRange(matches.pagesWithoutText);
  return `${found} ${
    one
      ? translate("Page {pages} has no text to search, only pictures. Check it by eye.", { pages: missed })
      : translate("Pages {pages} have no text to search, only pictures. Check them by eye.", { pages: missed })
  }`;
}

/** Puts a box over every place a word appears. The boxes join the hand-drawn ones and can be undone. */
export function FindAndCover({ file, disabled, onFound }: FindAndCoverProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const wanted = query.trim();
    if (!wanted || searching) return;
    setSearching(true);
    setStatus(null);
    const { findText } = await import("@/lib/pdf/find-text");
    const result = await findText(file, wanted);
    // The file was removed or replaced meanwhile: these boxes belong to the old one.
    if (!alive.current) return;
    setSearching(false);
    if (!result.ok) {
      setStatus({ text: result.error.message, failed: true });
      return;
    }
    if (result.matches.matchCount > 0) onFound(result.matches.boxes);
    setStatus({ text: describe(wanted, result.matches), failed: false });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <Input
            label={t("Find a word or phrase")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoComplete="off"
            disabled={disabled}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={disabled || searching || query.trim() === ""}>
          <Search aria-hidden="true" className="h-4 w-4" />
          {searching ? t("Searching...") : t("Cover every match")}
        </Button>
      </div>
      <p role="status" className={`text-sm ${status?.failed ? "text-danger" : "text-muted-foreground"}`}>
        {status?.text ?? t("Upper and lower case count as the same.")}
      </p>
    </form>
  );
}
