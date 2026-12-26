"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FolderOpen, Pin, Search, X } from "lucide-react";
import { ToolIcon } from "@/components/ToolIcon";
import { GroupFilter } from "@/components/GroupFilter";
import { SupportMenu } from "@/components/SupportMenu";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UpdateNotice } from "@/components/UpdateNotice";
import { Button } from "@/components/ui/Button";
import { TOOLS, requiredCapabilities } from "@/lib/tools";
import {
  GROUP_LABELS,
  filterLabel,
  groupTools,
  matchesFilter,
  matchesQuery,
  parseGroupFilter,
  type GroupFilterValue,
} from "@/lib/categories";
import type { ToolDefinition } from "@/lib/types";
import { useCapabilities } from "@/hooks/useCapabilities";
import { togglePinned, usePinnedTools, useRecentTools } from "@/hooks/useToolShortcuts";
import { compatibleTools, setHandoff } from "@/lib/handoff";
import { formatBytes } from "@/lib/format";
import type { Capability } from "@/lib/types";
import { useT } from "@/hooks/useT";
import { translate } from "@/lib/i18n";

const CAPABILITY_LABELS: Record<Capability, string> = {
  libreoffice: "LibreOffice",
  ghostscript: "Ghostscript",
  word: "Microsoft Word",
};

function useMissingProgram(tool: ToolDefinition): string | null {
  const { capabilities, loading } = useCapabilities();
  const required = requiredCapabilities(tool);
  if (loading || required.length === 0 || required.some((name) => capabilities[name].available)) return null;
  return required.map((name) => CAPABILITY_LABELS[name]).join(` ${translate("or")} `);
}

interface ToolRowProps {
  tool: ToolDefinition;
  pinned: boolean;
  onOpen?: () => void;
}

function ToolRow({ tool, pinned, onOpen }: ToolRowProps) {
  const t = useT();
  const missing = useMissingProgram(tool);
  return (
    <li className="group/row relative">
      <Link
        href={`/tools/${tool.slug}`}
        onClick={onOpen}
        title={missing ? t("{missing} is not installed on this computer", { missing }) : undefined}
        className="flex h-full items-start gap-3 rounded-lg border border-border bg-surface py-3 pl-4 pr-12 transition-[border-color,box-shadow] duration-150 hover:border-accent hover:shadow-glow focus-ring"
      >
        <ToolIcon name={tool.icon} className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
        <span className="min-w-0">
          <span className="block font-mono text-sm font-semibold text-foreground">{t(tool.title)}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{t(tool.description)}</span>
          {missing && (
            <span className="mt-1.5 inline-block rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
              {t("Needs {missing}", { missing })}
            </span>
          )}
        </span>
      </Link>
      {/* Beside the link, not inside it: a button nested in a link cannot be reached reliably.
          On a mouse it appears with the row's hover; touch screens always show it. */}
      <button
        type="button"
        aria-pressed={pinned}
        aria-label={t("Pin {title}", { title: t(tool.title) })}
        title={pinned ? t("Unpin") : t("Pin to the top")}
        onClick={() => togglePinned(tool.slug)}
        className={`absolute right-0.5 top-0.5 inline-flex h-11 w-11 items-center justify-center rounded-md transition-[color,opacity] duration-150 hover:text-accent focus-ring ${
          pinned
            ? "text-accent"
            : "text-muted-foreground focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:hover)]:opacity-0"
        }`}
      >
        <Pin aria-hidden="true" className={`h-4 w-4 ${pinned ? "fill-current" : ""}`} />
      </button>
    </li>
  );
}

function ShortcutRow({ title, tools }: { title: string; tools: ToolDefinition[] }) {
  const t = useT();
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-mono text-sm font-semibold text-muted-foreground">{title}</h2>
      <ul className="flex flex-wrap gap-2">
        {tools.map((tool) => (
          <li key={tool.slug}>
            <Link
              href={`/tools/${tool.slug}`}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm text-foreground hover:border-accent hover:text-accent focus-ring"
            >
              <ToolIcon name={tool.icon} className="h-4 w-4 shrink-0 text-accent" />
              {t(tool.title)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Pinned and recently used tools. Renders nothing for someone new, so their first view is unchanged. */
function Shortcuts() {
  const t = useT();
  const pinned = usePinnedTools();
  const recent = useRecentTools().filter((tool) => !pinned.includes(tool));
  if (pinned.length === 0 && recent.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      {pinned.length > 0 && <ShortcutRow title={t("Pinned")} tools={pinned} />}
      {recent.length > 0 && <ShortcutRow title={t("Recent")} tools={recent} />}
    </div>
  );
}

function describeFiles(files: File[]): string {
  const size = formatBytes(files.reduce((sum, file) => sum + file.size, 0));
  return files.length === 1 ? `${files[0].name} · ${size}` : translate("{filesCount} files · {size}", { filesCount: files.length, size });
}

/**
 * Start from the file instead of the tool: drop it anywhere on the page, and the cards below
 * narrow to the tools that can open it.
 */
function FilePicker({ files, onFiles }: { files: File[]; onFiles: (files: File[]) => void }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    // Enter and leave also fire for every element the pointer crosses, so they are counted.
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    function handleEnter(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth++;
      setDragging(true);
    }
    function handleLeave(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    }
    function handleOver(event: DragEvent) {
      // Without this the browser opens the file itself and leaves the app.
      if (hasFiles(event)) event.preventDefault();
    }
    function handleDrop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const dropped = Array.from(event.dataTransfer?.files ?? []);
      if (dropped.length > 0) onFiles(dropped);
    }
    window.addEventListener("dragenter", handleEnter);
    window.addEventListener("dragleave", handleLeave);
    window.addEventListener("dragover", handleOver);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragenter", handleEnter);
      window.removeEventListener("dragleave", handleLeave);
      window.removeEventListener("dragover", handleOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, [onFiles]);

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-4 rounded-lg border-2 border-dashed px-5 py-6 lg:min-h-48 lg:content-center lg:px-8 transition-colors duration-150 ${
        dragging ? "border-accent bg-accent/10 shadow-glow" : "border-border-strong bg-surface"
      }`}
    >
      <p role="status" className="min-w-0 flex-1 basis-64 break-words text-sm text-foreground lg:basis-full">
        {dragging ? (
          t("Drop it to see which tools can open it.")
        ) : files.length > 0 ? (
          <>
            <span className="break-all font-mono">{describeFiles(files)}</span>
            <span className="block text-muted-foreground">{files.length === 1 ? t("Pick a tool below to open it.") : t("Pick a tool below to open them.")}</span>
          </>
        ) : (
          <>
            <span className="block text-base font-medium">{t("Drop a file anywhere on this page")}</span>
            <span className="mt-1 block text-muted-foreground">{t("The list below then shows only the tools that can open it.")}</span>
          </>
        )}
      </p>
      <input
        ref={inputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          // Cleared so choosing the same file again still counts as a change.
          event.target.value = "";
          if (chosen.length > 0) onFiles(chosen);
        }}
      />
      <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>
        <FolderOpen aria-hidden="true" className="h-4 w-4" />
        {files.length > 0 ? t("Choose another") : t("Choose a file")}
      </Button>
      {files.length > 0 && (
        <Button type="button" variant="ghost" onClick={() => onFiles([])}>
          <X aria-hidden="true" className="h-4 w-4" />
          {t("Show all tools")}
        </Button>
      )}
    </div>
  );
}

const FILTER_PARAM = "category";
const QUERY_PARAM = "q";

function countsFor(tools: ToolDefinition[], query: string): Record<GroupFilterValue, number> {
  const matching = tools.filter((tool) => matchesQuery(tool, query));
  const count = (filter: GroupFilterValue) => matching.filter((tool) => matchesFilter(tool, filter)).length;
  return {
    all: count("all"),
    pdf: count("pdf"),
    edit: count("edit"),
    pages: count("pages"),
    convert: count("convert"),
    protect: count("protect"),
    images: count("images"),
    files: count("files"),
  };
}

/** The filter bar plus the grid, with no URL hooks so it can also be the Suspense fallback. */
function ToolBrowserView({
  filter,
  onChange,
  query,
  onQueryChange,
  onReset,
  notice,
}: {
  filter: GroupFilterValue;
  onChange: (value: GroupFilterValue) => void;
  query: string;
  onQueryChange: (value: string) => void;
  /** Clears search and category together. */
  onReset: () => void;
  /** Shown under the introduction. */
  notice?: React.ReactNode;
}) {
  const t = useT();
  const searchRef = useRef<HTMLInputElement>(null);
  const pinned = usePinnedTools();
  const [files, setFiles] = useState<File[]>([]);
  const tools = useMemo(() => {
    if (files.length === 0) return TOOLS;
    return compatibleTools(files.map(({ name, type }) => ({ name, mimeType: type })), null);
  }, [files]);
  const counts = countsFor(tools, query);
  const browsing = files.length === 0 && filter === "all" && query.trim() === "";
  // "/" and Ctrl+K jump to the search box, unless the person is already typing in a field.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;
      const wantsSearch =
        (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) ||
        (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey));
      if (!wantsSearch) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, []);

  const sections = groupTools(tools.filter((tool) => matchesFilter(tool, filter) && matchesQuery(tool, query)));

  return (
    <>
      <div className="grid gap-6 lg:mb-3 lg:grid-cols-2 lg:gap-10">
        <div className="flex flex-col justify-center gap-3">
          <h1 className="text-balance font-mono text-2xl font-semibold leading-tight text-foreground sm:text-3xl sm:leading-tight">
            {t("PDF, image and Office tools that never upload your files")}
          </h1>
          <p className="max-w-prose text-base text-muted-foreground">
            {t("Most of the {count} tools run right in this window. A few hand the file to Microsoft Office, LibreOffice or Ghostscript on this computer.", { count: TOOLS.length })}
          </p>
          {notice}
        </div>
        <FilePicker files={files} onFiles={setFiles} />
      </div>
      {browsing && <Shortcuts />}

      {/* Solid background, not blur: the bar stays readable over the list when it sticks. */}
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-2 border-b border-border bg-background px-4 py-3 sm:-mx-6 sm:gap-3 sm:px-6">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                onQueryChange("");
              }
            }}
            aria-label={t("Search tools")}
            aria-keyshortcuts="/ Control+K"
            placeholder={t("Search tools (press / to focus)")}
            autoComplete="off"
            className="h-11 w-full rounded-md border border-border-strong bg-surface pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-ring focus-visible:border-accent"
          />
        </div>
        <GroupFilter value={filter} onChange={onChange} counts={counts} />
        <p role="status" className="sr-only">
          {t("Showing {count} tool{s}", { count: counts[filter], s: counts[filter] === 1 ? "" : "s" })}
        </p>
      </div>

      {sections.length === 0 && (
        <div className="flex flex-col items-start gap-3 py-6">
          <p className="text-foreground">
            {tools.length === 0 ? (
              t("No single tool takes all of these files together. Add fewer files, or files of one type.")
            ) : query.trim() !== "" ? (
              <>
                {t("No tool matches")} <span className="font-mono">&ldquo;{query}&rdquo;</span>
                {filter !== "all" ? " " + t("in {group}", { group: t(filterLabel(filter)) }) : ""}
                {files.length > 0 ? " " + t("for this file") : ""}.
              </>
            ) : (
              t("Nothing in {group} opens this file.", { group: t(filterLabel(filter)) })
            )}
          </p>
          <button
            type="button"
            onClick={() => {
              setFiles([]);
              onReset();
            }}
            className="inline-flex h-11 items-center rounded-md border border-border-strong bg-surface px-4 text-sm font-medium text-foreground hover:border-accent hover:text-accent focus-ring"
          >
            {t("Show all tools")}
          </button>
        </div>
      )}

      {sections.map(({ group, tools }) => (
        <section key={group} className="flex flex-col gap-3">
          <h2 className="font-mono text-base font-semibold text-foreground">{t(GROUP_LABELS[group])}</h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((tool) => (
              <ToolRow
                key={tool.slug}
                tool={tool}
                pinned={pinned.includes(tool)}
                onOpen={files.length > 0 ? () => setHandoff(files) : undefined}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Reads and writes the filter in the URL, so a filtered view can be bookmarked and Back behaves. */
function ToolBrowser() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filter = parseGroupFilter(searchParams.get(FILTER_PARAM));
  // The box holds its own text so typing never waits on the router; the URL follows it.
  const [query, setQuery] = useState(searchParams.get(QUERY_PARAM) ?? "");

  function writeUrl(nextFilter: GroupFilterValue, nextQuery: string) {
    const params = new URLSearchParams();
    if (nextFilter !== "all") params.set(FILTER_PARAM, nextFilter);
    if (nextQuery.trim() !== "") params.set(QUERY_PARAM, nextQuery);
    const text = params.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  }

  return (
    <ToolBrowserView
      filter={filter}
      onChange={(next) => writeUrl(next, query)}
      query={query}
      onQueryChange={(next) => {
        setQuery(next);
        writeUrl(filter, next);
      }}
      onReset={() => {
        setQuery("");
        writeUrl("all", "");
      }}
      notice={<UpdateNotice />}
    />
  );
}

export default function Home() {
  return (
    <main className="hud-grid min-h-dvh">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-1 px-4 sm:px-6">
          <p className="whitespace-nowrap font-mono text-sm font-semibold text-foreground">
            <span aria-hidden="true" className="text-accent max-[23rem]:hidden">&gt;_ </span>
            Local File Toolkit
          </p>
          <div className="-mr-3 flex shrink-0 items-center">
            <SupportMenu className="max-sm:hidden" />
            {/* The narrowest phones have no room for it here; every tool page still has it in the menu. */}
            <SupportMenu compact className="max-[23rem]:hidden sm:hidden" />
            <LanguageSwitch />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <div className="animate-fade-in mx-auto flex w-full max-w-6xl flex-col gap-7 px-4 pb-8 pt-8 sm:px-6 lg:pt-12">
        {/* useSearchParams needs a Suspense boundary on a prerendered page. The fallback
            is the same unfiltered grid, so first paint is not empty. */}
        <Suspense fallback={<ToolBrowserView filter="all" onChange={() => {}} query="" onQueryChange={() => {}} onReset={() => {}} />}>
          <ToolBrowser />
        </Suspense>
      </div>
    </main>
  );
}
