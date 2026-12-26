"use client";

import { useSyncExternalStore } from "react";
import { getToolBySlug } from "@/lib/tools";
import type { ToolDefinition } from "@/lib/types";

const PINNED_KEY = "local-file-toolkit:pinned-tools";
const RECENT_KEY = "local-file-toolkit:recent-tools";
const MAX_RECENT = 6;
const EMPTY: ToolDefinition[] = [];

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; tools: ToolDefinition[] }>();
/** Stands in for storage when the browser blocks it, so pins still work until the page closes. */
const memory = new Map<string, string>();

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

/** Returns the same array until the stored text changes, which useSyncExternalStore relies on. */
function read(key: string): ToolDefinition[] {
  const raw = readRaw(key);
  const cached = cache.get(key);
  if (cached && cached.raw === raw) return cached.tools;

  let slugs: unknown = [];
  try {
    slugs = raw ? JSON.parse(raw) : [];
  } catch {
    // Not JSON: treat it as empty.
  }
  const tools = (Array.isArray(slugs) ? slugs : [])
    .map((slug) => (typeof slug === "string" ? getToolBySlug(slug) : undefined))
    .filter((tool) => tool !== undefined);
  cache.set(key, { raw, tools });
  return tools;
}

function write(key: string, slugs: string[]): void {
  const raw = JSON.stringify(slugs);
  memory.set(key, raw);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Storage blocked or full: `memory` above still holds the list.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Fires when another tab changes the list.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const slugsOf = (tools: ToolDefinition[]) => tools.map((tool) => tool.slug);

export function usePinnedTools(): ToolDefinition[] {
  return useSyncExternalStore(
    subscribe,
    () => read(PINNED_KEY),
    () => EMPTY,
  );
}

export function useRecentTools(): ToolDefinition[] {
  return useSyncExternalStore(
    subscribe,
    () => read(RECENT_KEY),
    () => EMPTY,
  );
}

export function togglePinned(slug: string): void {
  const slugs = slugsOf(read(PINNED_KEY));
  write(PINNED_KEY, slugs.includes(slug) ? slugs.filter((other) => other !== slug) : [...slugs, slug]);
}

/** Called when a tool receives a file, so a page opened by mistake does not end up in the list. */
export function recordRecent(slug: string): void {
  const slugs = slugsOf(read(RECENT_KEY));
  if (slugs[0] === slug) return;
  write(RECENT_KEY, [slug, ...slugs.filter((other) => other !== slug)].slice(0, MAX_RECENT));
}
