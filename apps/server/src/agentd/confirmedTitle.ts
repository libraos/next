import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { truncate } from "@t3tools/shared/String";

/**
 * A new thread's title from a confirmed message's text. A client seeds the title from what was
 * typed, before any before-send hook ran; once a hook rewrote the message (masked a name, say),
 * that seed would carry the words it hid into the thread's events, the agent's session title and
 * the title model. This derives it again from the confirmed text, as the client derives its seed.
 */
export function confirmedTitleSeed(text: string): string {
  const prose = replaceComposerContextReferences(text, (reference) =>
    reference.kind === "image" ? "" : reference.label,
  );
  const plain = assistantCitationsToPlainText(composerFileLinksToPlainText(prose))
    .trim()
    .replace(/\s+/gu, " ")
    .normalize("NFC");
  return plain.length > 0 ? truncate(plain) : "New thread";
}
