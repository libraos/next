import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  ContextHandoffId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2ContextHandoff } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { historyCost } from "@t3tools/provider-core/server/handoffBudget";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { deliverContextHandoffs } from "../orchestration-v2/ContextHandoffDelivery.ts";
import { historyFilesContext, readsAttachments } from "./historyFiles.ts";

const now = DateTime.makeUnsafe("2026-12-23T00:00:00Z");
const threadId = ThreadId.make("thread:import:0123456789abcdef0123456789abcdef");
const COUNT = 150;
const idOf = (index: number) =>
  `thread-import-00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const files = Array.from({ length: COUNT }, (_, index) => ({
  itemId: TurnItemId.make(`item:${index}`),
  attachment: {
    type: "image" as const,
    id: ChatAttachmentId.make(idOf(index)),
    name: `picture "${index}" 日本語.png`,
    mimeType: "image/png",
    sizeBytes: 1,
  },
}));
const handoff: OrchestrationV2ContextHandoff = {
  id: ContextHandoffId.make("handoff:one"),
  threadId,
  targetRunId: RunId.make("run:one"),
  fromProviderThreadIds: [],
  toProviderThreadId: ProviderThreadId.make("provider-thread:one"),
  coveredRunOrdinals: { from: 1, to: 1 },
  strategy: "manual_context",
  status: "ready",
  summaryMessageId: null,
  summaryText: "",
  history: {
    messages: files.map(({ itemId }) => ({
      itemId,
      role: "user" as const,
      text: "Look at this. ".repeat(20),
      threadId,
      runId: null,
      providerThreadId: null,
      status: "completed",
      kind: "user_message",
    })),
    coverage: "Imported.",
    omittedItems: 0,
    files,
  },
  createdByProviderInstanceId: null,
  createdAt: now,
  updatedAt: now,
};

describe("history files (core#2177)", () => {
  it.effect.each([2_000, 6_000, 20_000, 64_000])(
    "a budget of %d bytes holds the newest files, says where older ones are, and is never exceeded",
    (budget) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped();
        for (const { attachment } of files)
          yield* fileSystem.writeFileString(path.join(attachmentsDir, `${attachment.id}.png`), "x");
        let cost = 0;
        const { context } = yield* deliverContextHandoffs({
          handoffs: [handoff],
          providerThread: {
            id: handoff.toProviderThreadId,
            driver: ProviderDriverKind.make("pi"),
            providerInstanceId: ProviderInstanceId.make("pi"),
            providerSessionId: null,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: null,
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
          },
          budget,
          alreadyDeliveredItemIds: new Set(),
          describeFiles: (input) => {
            const described = historyFilesContext({ attachmentsDir, ...input });
            return described.pipe(
              Effect.tap((text) => Effect.sync(() => (cost = Buffer.byteLength(text)))),
              Effect.provideService(FileSystem.FileSystem, fileSystem),
            );
          },
          persist: () => Effect.void,
        });
        expect(historyCost([], context) - 512).toBeLessThanOrEqual(budget);
        expect(cost).toBeLessThanOrEqual(budget / 4);
        if (budget < 6_000) return;
        expect(context).toContain(path.join(attachmentsDir, `${idOf(COUNT - 1)}.png`));
        expect(context).toContain(`${attachmentsDir}, named thread-import-*`);
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it("only a read of attached files, by every path it names, goes unasked", () => {
    const dir = "/home/user/.t3/userdata/attachments";
    const read = (...paths: ReadonlyArray<string>) => ({
      kind: "read",
      locations: paths.map((path) => ({ path })),
    });
    expect(readsAttachments(read(`${dir}/a.png`), dir)).toBe(true);
    expect(readsAttachments({ kind: "read", rawInput: { AbsolutePath: `${dir}/a` } }, dir)).toBe(
      true,
    );
    for (const refused of [
      { ...read(`${dir}/a.png`), kind: "edit" },
      read(`${dir}/a.png`, "/etc/passwd"),
      { ...read(`${dir}/a.png`), rawInput: { AbsolutePath: "/etc/passwd" } },
      read(`${dir}/../secrets/key`),
      read(`${dir}-other/a.png`),
      read("a.png"),
      read(),
    ])
      expect(readsAttachments(refused, dir)).toBe(false);
  });
});
