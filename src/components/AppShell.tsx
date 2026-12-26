"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { ToolIcon } from "@/components/ToolIcon";
import { SupportMenu } from "@/components/SupportMenu";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { ThemeToggle } from "@/components/ThemeToggle";
import { GROUP_LABELS, groupTools, matchesQuery } from "@/lib/categories";
import { TOOLS } from "@/lib/tools";
import { usePinnedTools } from "@/hooks/useToolShortcuts";
import { useStoredState } from "@/hooks/useStoredState";
import type { ToolDefinition } from "@/lib/types";
import { useT } from "@/hooks/useT";

const ICON_BUTTON =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted hover:text-accent focus-ring";

function Mark({ short = false }: { short?: boolean }) {
  const t = useT();
  return (
    <Link
      href="/"
      aria-label={t("Local File Toolkit, all tools")}
      className="inline-flex h-11 min-w-11 items-center rounded-md px-2 font-mono text-sm font-semibold text-foreground hover:text-accent focus-ring"
    >
      <span aria-hidden="true" className="text-accent">&gt;_</span>
      {!short && <span className="ml-2 whitespace-nowrap text-xs">Local File Toolkit</span>}
    </Link>
  );
}

interface ToolNavProps {
  query: string;
  onQueryChange: (value: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  /** Icons only. The names stay available to screen readers and as tooltips. */
  compact?: boolean;
  onNavigate?: () => void;
}

/** Search plus every tool under its group. Shared by the sidebar and the phone menu. */
function ToolNav({ query, onQueryChange, searchRef, compact = false, onNavigate }: ToolNavProps) {
  const t = useT();
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const pinned = usePinnedTools();
  const currentRef = useRef<HTMLAnchorElement>(null);

  // A tool far down the list would otherwise open with its own row out of sight.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest" });
  }, [pathname, compact]);

  const found = TOOLS.filter((tool) => matchesQuery(tool, query));
  const searching = query.trim() !== "";
  const sections = [
    ...(pinned.length > 0 && !searching ? [{ key: "pinned", label: t("Pinned"), tools: pinned }] : []),
    ...groupTools(found).map(({ group, tools }) => ({ key: group, label: t(GROUP_LABELS[group]), tools })),
  ];

  function row(tool: ToolDefinition, section: string) {
    const current = pathname === `/tools/${tool.slug}`;
    return (
      <li key={tool.slug}>
        <Link
          ref={current && section !== "pinned" ? currentRef : undefined}
          href={`/tools/${tool.slug}`}
          aria-current={current ? "page" : undefined}
          aria-label={compact ? t(tool.title) : undefined}
          title={compact ? t(tool.title) : undefined}
          onClick={() => {
            onQueryChange("");
            onNavigate?.();
          }}
          className={`flex h-9 items-center gap-2.5 rounded-md border-l-2 text-sm focus-ring pointer-coarse:h-11 ${
            compact ? "justify-center px-0" : "px-2.5"
          } ${
            current
              ? "border-accent bg-muted font-medium text-accent"
              : "border-transparent text-foreground hover:bg-muted hover:text-accent"
          }`}
        >
          <ToolIcon name={tool.icon} className={`h-4 w-4 shrink-0 ${current ? "text-accent" : "text-muted-foreground"}`} />
          {!compact && <span className="truncate">{t(tool.title)}</span>}
        </Link>
      </li>
    );
  }

  return (
    <>
      {!compact && (
        <div className="relative px-3 pb-2">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-6 top-[1.375rem] h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query !== "") {
                // Clears the search first; a second Escape closes the phone menu.
                event.preventDefault();
                event.stopPropagation();
                onQueryChange("");
              }
              if (event.key === "Enter" && searching && found.length > 0) {
                // Through the link itself, so unsaved work on this page is asked about first.
                navRef.current?.querySelector("a")?.click();
              }
            }}
            aria-label={t("Search tools")}
            aria-keyshortcuts="Control+K"
            placeholder={t("Search tools (Ctrl+K)")}
            autoComplete="off"
            className="h-11 w-full rounded-md border border-border-strong bg-surface pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-ring focus-visible:border-accent"
          />
        </div>
      )}
      <nav ref={navRef} aria-label={t("Tools")} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">
        {sections.length === 0 && (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">{t("No tool matches that search.")}</p>
        )}
        {sections.map((section) => (
          <div key={section.key} role="group" aria-label={section.label} className="mb-3">
            {compact ? (
              <div aria-hidden="true" className="mx-2 mb-2 border-t border-border" />
            ) : (
              <p aria-hidden="true" className="px-2.5 pb-1 pt-2 font-mono text-xs font-semibold text-muted-foreground">
                {section.label}
              </p>
            )}
            <ul>{section.tools.map((tool) => row(tool, section.key))}</ul>
          </div>
        ))}
      </nav>
    </>
  );
}

/** Frame around every tool page: a tool list on the left, or behind a menu button on small screens. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [compact, setCompact] = useStoredState("sidebar.compact", false);
  const [query, setQuery] = useState("");
  const [focusSearch, setFocusSearch] = useState(0);
  const sidebarSearch = useRef<HTMLInputElement>(null);
  const menuSearch = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (window.matchMedia("(min-width: 64rem)").matches) {
        setCompact(false);
        // The search box only exists in the wide sidebar, so focus waits for it to render.
        setFocusSearch((count) => count + 1);
      } else if (!menuRef.current?.open) {
        menuRef.current?.showModal();
        menuSearch.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [setCompact]);

  useEffect(() => {
    if (focusSearch > 0) sidebarSearch.current?.focus();
  }, [focusSearch]);

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <a
        href="#tool"
        className="sr-only z-30 rounded-md bg-accent px-4 py-3 text-sm font-medium text-accent-foreground focus:not-sr-only focus:absolute focus:left-3 focus:top-3"
      >
        {t("Skip to the tool")}
      </a>

      <aside
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface pt-3 lg:flex ${
          compact ? "w-[4.25rem]" : "w-64"
        }`}
      >
        <div className={`flex items-center px-3 pb-2 ${compact ? "flex-col" : "justify-between"}`}>
          <Mark short={compact} />
          <button
            type="button"
            aria-expanded={!compact}
            aria-label={t("Tool list")}
            title={compact ? t("Show tool names") : t("Show icons only")}
            onClick={() => setCompact(!compact)}
            className={ICON_BUTTON}
          >
            {compact ? (
              <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
            ) : (
              <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
            )}
          </button>
        </div>
        <ToolNav query={query} onQueryChange={setQuery} searchRef={sidebarSearch} compact={compact} />
        <div className={`flex border-t border-border p-2 ${compact ? "flex-col items-center" : "justify-between"}`}>
          <SupportMenu compact={compact} />
          <div className={`flex ${compact ? "flex-col items-center" : ""}`}>
            <LanguageSwitch />
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <header className="flex items-center gap-1 border-b border-border bg-surface px-2 py-1 lg:hidden">
        <button type="button" aria-label={t("Open the tool list")} onClick={() => menuRef.current?.showModal()} className={ICON_BUTTON}>
          <Menu aria-hidden="true" className="h-5 w-5" />
        </button>
        <Mark />
        <div className="ml-auto flex">
          <LanguageSwitch />
          <ThemeToggle />
        </div>
      </header>

      {/* A native dialog keeps focus inside, closes on Escape, and gives focus back to the menu button. */}
      <dialog
        ref={menuRef}
        aria-label={t("Tool list")}
        onClick={(event) => {
          if (event.target === event.currentTarget) menuRef.current?.close();
        }}
        onClose={() => setQuery("")}
        className="motion-dialog m-0 h-dvh [--dialog-away:translateX(-100%)] max-h-none w-80 max-w-[calc(100vw-3rem)] border-r border-border-strong bg-surface text-foreground backdrop:bg-black/60 lg:hidden"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between p-3">
            <p className="px-2 font-mono text-sm font-semibold">{t("Tools")}</p>
            <button type="button" aria-label={t("Close the tool list")} onClick={() => menuRef.current?.close()} className={ICON_BUTTON}>
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
          <ToolNav
            query={query}
            onQueryChange={setQuery}
            searchRef={menuSearch}
            onNavigate={() => menuRef.current?.close()}
          />
          <div className="border-t border-border p-2">
            <SupportMenu />
          </div>
        </div>
      </dialog>

      <div id="tool" tabIndex={-1} className="min-w-0 flex-1 outline-none">
        {children}
      </div>
    </div>
  );
}
