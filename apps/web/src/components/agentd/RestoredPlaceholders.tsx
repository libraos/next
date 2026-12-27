import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";

import { useThreadPlaceholders } from "~/lib/agentdState";
import type { MarkdownExtensions } from "~/markdown/wordsHast";
import {
  hasPlaceholders,
  placeholderExtensions,
  restorePlaceholders,
} from "./restorePlaceholders.logic";

/**
 * ChatMarkdown props that show `text`'s placeholders as their originals, and whether any are.
 * `base` is the message's own Markdown extensions, kept as they are.
 */
export function useRestoredMarkdown(
  threadRef: ScopedThreadRef | null | undefined,
  text: string,
  base?: MarkdownExtensions,
) {
  const map = useThreadPlaceholders(threadRef);
  const restoring = map !== null && hasPlaceholders(text, map);
  return {
    restoring,
    markdownProps: { extensions: restoring ? placeholderExtensions(map, base) : base },
  };
}

/** `text` with the thread's placeholders replaced by their originals, as copy gives it. */
export function useRestoredText(threadRef: ScopedThreadRef | null | undefined, text: string) {
  return restorePlaceholders(text, useThreadPlaceholders(threadRef));
}

export function RestoredPlaceholdersNote() {
  return (
    <p className="mt-1 text-muted-foreground text-xs">
      <T>Highlighted values are shown restored here. The agent saw only placeholders.</T>
    </p>
  );
}
