import { msg, translatorFor, type Msg } from "./i18n";
import type { ToolDefinition, ToolGroup } from "./types";

/** Display order everywhere tools are listed (home, sidebar, "Use in another tool"). */
export const GROUP_ORDER: ToolGroup[] = ["edit", "pages", "convert", "protect", "images", "files"];

/** Named after the job a person comes with, not after the file type. */
export const GROUP_LABELS: Record<ToolGroup, Msg> = {
  edit: msg("Edit and mark"),
  pages: msg("Pages"),
  convert: msg("Convert and compress"),
  protect: msg("Protect and inspect"),
  images: msg("Images"),
  files: msg("Files"),
};

/** "pdf" has no button of its own: it keeps links and bookmarks from before the groups working. */
export type GroupFilterValue = ToolGroup | "all" | "pdf";

/** Category names used in links before the groups existed. */
const OLD_NAMES: Record<string, GroupFilterValue> = { pdf: "pdf", image: "images", utility: "files" };

export function parseGroupFilter(value: string | null): GroupFilterValue {
  return GROUP_ORDER.find((group) => group === value) ?? (value ? OLD_NAMES[value] : undefined) ?? "all";
}

export function matchesFilter(tool: ToolDefinition, filter: GroupFilterValue): boolean {
  if (filter === "all") return true;
  return filter === "pdf" ? tool.category === "pdf" : tool.group === filter;
}

export function filterLabel(filter: GroupFilterValue): Msg {
  if (filter === "all") return msg("the list");
  return filter === "pdf" ? msg("PDF tools") : GROUP_LABELS[filter];
}

/** Every word typed must appear in the tool's name, description, or address, in either language. */
export function matchesQuery(tool: ToolDefinition, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const names = [translatorFor("en"), translatorFor("id")].map((t) => `${t(tool.title)} ${t(tool.description)}`);
  const haystack = `${names.join(" ")} ${tool.slug.replace(/-/g, " ")}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export interface ToolGroupSection {
  group: ToolGroup;
  tools: ToolDefinition[];
}

/** Tools under their group headings, without empty groups. */
export function groupTools(tools: ToolDefinition[]): ToolGroupSection[] {
  return GROUP_ORDER.map((group) => ({ group, tools: tools.filter((tool) => tool.group === group) })).filter(
    (section) => section.tools.length > 0,
  );
}
