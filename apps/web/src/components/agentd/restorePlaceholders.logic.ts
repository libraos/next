import type { AgentdPlaceholderMap } from "@t3tools/contracts/agentdPlugins";
import type { Element, ElementContent, Root } from "hast";

import type { MarkdownExtensions } from "~/markdown/wordsHast";

// A thread's replies come back with the placeholders a before-send hook put in its messages. The
// client shows and copies them with the original values; the agent and provider never see those.

const patterns = new WeakMap<AgentdPlaceholderMap, RegExp | null>();

/** Every placeholder of the map, longest first, so `[P_10]` is not read as `[P_1]` and a `0`. */
function placeholderPattern(map: AgentdPlaceholderMap): RegExp | null {
  if (patterns.has(map)) return patterns.get(map) ?? null;
  const keys = Object.keys(map).toSorted((a, b) => b.length - a.length || a.localeCompare(b));
  const pattern =
    keys.length === 0
      ? null
      : new RegExp(keys.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  patterns.set(map, pattern);
  return pattern;
}

export function hasPlaceholders(text: string, map: AgentdPlaceholderMap | null): boolean {
  const pattern = map === null ? null : placeholderPattern(map);
  // search, unlike test, ignores and keeps the shared global pattern's lastIndex.
  return pattern !== null && text.search(pattern) >= 0;
}

/** The text with each placeholder replaced by its original value, as copy gives it. */
export function restorePlaceholders(text: string, map: AgentdPlaceholderMap | null): string {
  const pattern = map === null ? null : placeholderPattern(map);
  if (pattern === null) return text;
  return text.replace(pattern, (placeholder) => map?.[placeholder] ?? placeholder);
}

function restoredNodes(
  value: string,
  map: AgentdPlaceholderMap,
  pattern: RegExp,
  marked: boolean,
): ElementContent[] | null {
  const nodes: ElementContent[] = [];
  let cursor = 0;
  // matchAll starts at the pattern's lastIndex.
  pattern.lastIndex = 0;
  for (const match of value.matchAll(pattern)) {
    const placeholder = match[0];
    const original = map[placeholder];
    if (original === undefined) continue;
    if (match.index > cursor) nodes.push({ type: "text", value: value.slice(cursor, match.index) });
    nodes.push(
      marked
        ? {
            type: "element",
            tagName: "span",
            properties: { dataAgentdRestored: placeholder },
            children: [{ type: "text", value: original }],
          }
        : { type: "text", value: original },
    );
    cursor = match.index + placeholder.length;
  }
  if (cursor === 0) return null;
  if (cursor < value.length) nodes.push({ type: "text", value: value.slice(cursor) });
  return nodes;
}

/**
 * Shows each placeholder in rendered Markdown as its original value, marked. A code block reads
 * its text as written, so there the value goes in unmarked.
 */
export function restorePlaceholdersInHast(
  tree: Root | Element,
  map: AgentdPlaceholderMap,
  inCodeBlock = false,
): void {
  const pattern = placeholderPattern(map);
  if (pattern === null) return;
  const children: Array<Root["children"][number]> = [];
  for (const child of tree.children) {
    const last = children.at(-1);
    // Text can arrive split around `[` and `]`; a placeholder must be matched whole.
    if (child.type === "text" && last?.type === "text") {
      children[children.length - 1] = { type: "text", value: last.value + child.value };
    } else {
      children.push(child);
    }
  }
  tree.children = children.flatMap<Root["children"][number]>((child) => {
    if (child.type === "element") {
      restorePlaceholdersInHast(child, map, inCodeBlock || child.tagName === "pre");
      return [child];
    }
    if (child.type !== "text") return [child];
    return restoredNodes(child.value, map, pattern, !inCodeBlock) ?? [child];
  }) as Root["children"];
}

const extensionsByMap = new WeakMap<
  AgentdPlaceholderMap,
  WeakMap<MarkdownExtensions, MarkdownExtensions>
>();
const NO_EXTENSIONS: MarkdownExtensions = {};

/** `base` with the thread's placeholders restored; one object per pair, as renderers cache by it. */
export function placeholderExtensions(
  map: AgentdPlaceholderMap,
  base: MarkdownExtensions = NO_EXTENSIONS,
): MarkdownExtensions {
  let byBase = extensionsByMap.get(map);
  if (!byBase) extensionsByMap.set(map, (byBase = new WeakMap()));
  let extensions = byBase.get(base);
  if (!extensions) byBase.set(base, (extensions = { ...base, placeholders: map }));
  return extensions;
}
