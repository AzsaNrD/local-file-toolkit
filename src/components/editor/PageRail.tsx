"use client";

import { useEffect, useRef, useState } from "react";
import type { EditSession } from "@/lib/pdf/edit/session";
import { useT } from "@/hooks/useT";

const THUMB_WIDTH = 150;

export interface PageRailProps {
  session: EditSession;
  page: number;
  /** Pictures of pages as they look now, edits included. */
  current: Record<number, string>;
  edited: (page: number) => boolean;
  onPage: (page: number) => void;
}

/** Small pictures of every page. Each one is drawn when it scrolls into sight, not before. */
export function PageRail({ session, page, current, edited, onPage }: PageRailProps) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  const [drawn, setDrawn] = useState<{ session: EditSession; urls: Record<number, string> }>({ session, urls: {} });
  const urls = drawn.session === session ? drawn.urls : {};

  useEffect(() => {
    const root = list.current;
    if (!root) return;
    let cancelled = false;
    const queue: number[] = [];
    let busy = false;
    // One at a time: drawing many pages at once can use up the memory of the browser.
    const work = async () => {
      if (busy) return;
      busy = true;
      while (queue.length > 0 && !cancelled) {
        const number = queue.shift()!;
        try {
          const { url } = await session.render(number, undefined, THUMB_WIDTH);
          if (!cancelled) {
            setDrawn((before) => ({
              session,
              urls: { ...(before.session === session ? before.urls : {}), [number]: url },
            }));
          }
        } catch {
          // The number stays as the label.
        }
      }
      busy = false;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          queue.push(Number((entry.target as HTMLElement).dataset.page));
        }
        void work();
      },
      { root, rootMargin: "200px" },
    );
    for (const item of root.querySelectorAll("[data-page]")) observer.observe(item);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [session]);

  useEffect(() => {
    list.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [page]);

  return (
    <nav aria-label={t("Pages")} className="hidden min-w-0 sm:block xl:w-28 xl:shrink-0">
      <ol
        ref={list}
        className="flex gap-2 overflow-x-auto pb-2 xl:max-h-[calc(100dvh-15.5rem)] xl:flex-col xl:overflow-x-hidden xl:overflow-y-auto xl:pb-0"
      >
        {Array.from({ length: session.pageCount }, (_, index) => index + 1).map((number) => {
          const url = current[number] ?? urls[number];
          const changed = edited(number);
          return (
            <li key={number} data-page={number} className="w-20 shrink-0 xl:w-auto">
              <button
                type="button"
                aria-current={number === page ? "page" : undefined}
                aria-label={changed ? t("Page {page}, changed", { page: number }) : t("Page {page}", { page: number })}
                onClick={() => onPage(number)}
                className={`flex w-full flex-col items-center gap-1 rounded-md border p-1.5 focus-ring ${
                  number === page ? "border-accent bg-muted" : "border-border bg-surface hover:border-accent"
                }`}
              >
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local data URL from a canvas
                  <img src={url} alt="" className="max-h-28 w-auto max-w-full bg-paper" />
                ) : (
                  <span className="block aspect-[3/4] w-full bg-paper" />
                )}
                <span className={`font-mono text-xs ${number === page ? "text-accent" : "text-muted-foreground"}`}>
                  {number}
                  {changed && ` (${t("changed")})`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
