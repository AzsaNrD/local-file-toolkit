"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { confirmAction } from "@/components/ConfirmDialog";
import { translate } from "@/lib/i18n";

/** The part of the Navigation API used here. TypeScript does not describe it yet. */
interface TraverseEvent extends Event {
  navigationType: string;
  destination: { key: string; url: string };
}
interface NavigationApi extends EventTarget {
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
}

function askToLeave(): Promise<boolean> {
  return confirmAction({
    title: translate("Leave this page?"),
    body: translate("You have changes here that you have not saved to a file. If you leave, they are lost."),
    confirmLabel: translate("Leave without saving"),
    cancelLabel: translate("Stay here"),
  });
}

/**
 * Asks before leaving with edits that were never turned into a file. `work` is the edited state
 * itself, or null when nothing was changed. Once a run finishes (`done`), those exact edits count
 * as saved, so coming back to look at them does not bring the question up again.
 *
 * Covers every link in the app, the browser's Back and Forward buttons, and closing or reloading
 * the page. On closing and reloading the browser shows its own question, which no page can replace.
 * Back and Forward need the Navigation API; a browser without it leaves without asking.
 */
export function useUnsavedWork(work: unknown, done: boolean): void {
  const saved = useRef<unknown>(null);
  /** The link someone chose to follow anyway. */
  const allowed = useRef<HTMLAnchorElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (done) saved.current = work;
    if (work === null || done || saved.current === work) return;

    function handleUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    async function follow(link: HTMLAnchorElement) {
      if (!(await askToLeave())) return;
      if (!link.isConnected) {
        router.push(link.pathname + link.search + link.hash);
        return;
      }
      // Clicked again, so whatever else the link does on a click still happens.
      allowed.current = link;
      link.click();
      allowed.current = null;
    }
    function handleClick(event: MouseEvent) {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      if (link.origin !== window.location.origin) return;
      if (link.pathname === window.location.pathname || link === allowed.current) return;
      event.preventDefault();
      event.stopPropagation();
      void follow(link);
    }

    const navigation = (window as { navigation?: NavigationApi }).navigation;
    let leaving = false;
    function handleTraverse(event: Event) {
      const { navigationType, destination, cancelable } = event as TraverseEvent;
      if (navigationType !== "traverse" || leaving || !cancelable) return;
      if (new URL(destination.url).pathname === window.location.pathname) return;
      event.preventDefault();
      void askToLeave().then((leave) => {
        if (!leave) return;
        leaving = true;
        const { committed, finished } = navigation!.traverseTo(destination.key);
        // Both reject when another navigation gets in first; there is nothing to repair then.
        committed.catch(() => {});
        finished.catch(() => {});
      });
    }

    window.addEventListener("beforeunload", handleUnload);
    navigation?.addEventListener("navigate", handleTraverse);
    // Capture on window runs before the router's own click handling.
    window.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      navigation?.removeEventListener("navigate", handleTraverse);
      window.removeEventListener("click", handleClick, true);
    };
  }, [work, done, router]);
}
