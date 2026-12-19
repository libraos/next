import { toHtml } from "hast-util-to-html";
import { expect, it } from "vite-plus/test";

import { type MarkdownExtensions, wordsHast } from "~/markdown/wordsHast";

import {
  hasPlaceholders,
  placeholderExtensions,
  restorePlaceholders,
} from "./restorePlaceholders.logic";

const MAP = { "[PERSON_1]": "Maren Holloway", "[PERSON_10]": "Jonas Brekke", "[ORG_1]": "A&B Ltd" };

const html = (markdown: string, extensions: MarkdownExtensions) =>
  toHtml(
    wordsHast(markdown, {
      math: false,
      breaks: false,
      escapeHtml: false,
      insights: false,
      extensions,
    }),
  );

it("copies a reply with the originals in place of the placeholders", () => {
  expect(restorePlaceholders("[PERSON_10] pays [PERSON_1] for [ORG_1].", MAP)).toBe(
    "Jonas Brekke pays Maren Holloway for A&B Ltd.",
  );
  expect(restorePlaceholders("[PERSON_2] is unknown", MAP)).toBe("[PERSON_2] is unknown");
  expect(restorePlaceholders("[PERSON_1]", null)).toBe("[PERSON_1]");
  expect(hasPlaceholders("plain", MAP)).toBe(false);
  expect(hasPlaceholders("ask [ORG_1]", MAP)).toBe(true);
});

it("renders a reply's placeholders as marked originals, in prose and in code", () => {
  const extensions = placeholderExtensions(MAP);
  const prose = html("**[PERSON_1]** owes [ORG_1]; see `[PERSON_10]`.", extensions);
  expect(prose).toContain(
    '<strong><span data-agentd-restored="[PERSON_1]">Maren Holloway</span></strong> owes ' +
      '<span data-agentd-restored="[ORG_1]">A&#x26;B Ltd</span>; see ',
  );
  expect(prose).toMatch(
    /<code[^>]*><span data-agentd-restored="\[PERSON_10\]">Jonas Brekke<\/span><\/code>/,
  );
  expect(prose).not.toContain("[PERSON_1]<");
  // A code block shows its text as written there, so the value goes in unmarked.
  expect(html("```\n[PERSON_1] at [ORG_1]\n```", extensions)).toContain(
    "Maren Holloway at A&#x26;B Ltd",
  );
  expect(html("[PERSON_2] stays", extensions)).not.toContain("data-agentd-restored");
  expect(placeholderExtensions(MAP)).toBe(extensions);
});

it("keeps a sent message's own Markdown options while restoring it", () => {
  const base: MarkdownExtensions = { userMessage: true, leadingWhitespace: true };
  const extensions = placeholderExtensions(MAP, base);
  expect(extensions).toMatchObject(base);
  expect(placeholderExtensions(MAP, base)).toBe(extensions);
  expect(html("Hi [PERSON_1]", extensions)).toContain(
    '<span data-agentd-restored="[PERSON_1]">Maren Holloway</span>',
  );
});
