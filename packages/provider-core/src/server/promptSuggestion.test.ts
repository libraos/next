import { assert, describe, it } from "@effect/vitest";
<<<<<<< HEAD
import { MessageId, ThreadId } from "@t3tools/contracts";
=======
import { MessageId } from "@t3tools/contracts/baseSchemas";
>>>>>>> upstream/main
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";

import { offerablePromptSuggestion, repeatsAttachmentPrompt } from "./promptSuggestion.ts";

describe("offerablePromptSuggestion", () => {
  const turn = {
    message: {
      messageId: MessageId.make("message:code-word"),
      text: "The code word is tulip.",
      attachments: [],
      createdBy: "user",
      creationSource: "server",
    },
    appThread: {
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("thread:code-word"),
      },
    },
  } as const;

  it.each([
    ["Thanks! What was the code word again? Status: done", "Thanks! What was the code word again?"],
    ["Run the tests.\n\nStatus: remaining: wire the reader", "Run the tests."],
    ["run the tests Status: done", "run the tests"],
    ["Thanks! status: done. All tests pass.", "Thanks!"],
    ["Use the staging key. **Status:** blocked — needs a key", "Use the staging key."],
    ["Thanks! _Status: done_", "Thanks!"],
    ["谢谢！Status: done", "谢谢！"],
    ["Status: done\nNow deploy it", "Now deploy it"],
    ["Status: done", null],
  ])("drops the status line copied into %j", (suggestion, offered) => {
    assert.equal(offerablePromptSuggestion(turn, suggestion), offered);
  });

  it.each([
    "Set the ticket to status: done",
    "Set ticket.status: done",
    "What does Status: done mean?",
    "Is the deploy finished? Status: done or blocked?",
  ])("keeps a person's own words in %j", (suggestion) => {
    assert.equal(offerablePromptSuggestion(turn, suggestion), suggestion);
  });
});

describe("repeatsAttachmentPrompt", () => {
  it("rejects the attachment-only placeholder after a text-only turn", () => {
    const turn = {
      message: {
        messageId: MessageId.make("message:follow-up"),
        text: "Thanks, now fix the bug.",
        attachments: [],
        createdBy: "user",
        creationSource: "server",
      },
    } as const;
    assert.isTrue(repeatsAttachmentPrompt(turn, ATTACHMENT_ONLY_BOOTSTRAP_PROMPT));
    assert.isTrue(
      repeatsAttachmentPrompt(turn, `Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`),
    );
    assert.isTrue(
      repeatsAttachmentPrompt(turn, "[User attached one or more files without additional text.]"),
    );
    assert.isFalse(repeatsAttachmentPrompt(turn, "Run the tests."));
  });
});
