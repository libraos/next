// oxlint-disable effecttsgo/node-builtin-import -- a permission answer compares paths synchronously
import * as NodePath from "node:path";

import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  isMovedThreadId,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  isProviderNativeImageAttachment,
  providerMessageTextWithAttachmentPaths,
} from "@t3tools/provider-core/server/attachmentPrompt";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";

import { parseThreadSegmentFromAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import type { ProviderSwitchHistoryItem } from "../orchestration-v2/ProjectionStore.ts";
import { resolveExtractedTextPath } from "../provider/DocumentText.ts";

type HistoryFiles = Pick<NonNullable<OrchestrationV2ContextHandoff["history"]>, "files">;

/** More than one handoff has room to name. */
const MAX_KEPT_FILES = 200;

/** What was attached to the messages a handoff covers; their history is text only (core#2177). */
export function historyFilesOf(
  items: ReadonlyArray<OrchestrationV2TurnItem | ProviderSwitchHistoryItem>,
): HistoryFiles {
  const files = items.flatMap((item) =>
    "skipped" in item || "unread" in item || item.type !== "user_message"
      ? []
      : item.attachments.map((attachment) => ({
          itemId: item.id,
          // A screenshot's own record of the app it shows can be larger than the whole history.
          attachment:
            attachment.type === "image" ? { ...attachment, source: undefined } : attachment,
        })),
  );
  return files.length === 0 ? {} : { files: files.slice(-MAX_KEPT_FILES) };
}

const MOVED =
  "The imported messages were written on another computer, so a path in their text may not exist here. A file they say is on the user's computer stayed there: you cannot open it.";
const HEADING =
  "Files attached to the historical messages, by item ID, also of omitted items. Open one at its path when the request needs it:";

const jsonBytes = (text: string) => Buffer.byteLength(JSON.stringify(text));

interface Handed {
  readonly attachmentsDir: string;
  readonly handoffs: ReadonlyArray<Pick<OrchestrationV2ContextHandoff, "history">>;
  /** Items the agent's own session already has. */
  readonly deliveredItemIds: ReadonlySet<string>;
}

function newFiles({ handoffs, deliveredItemIds }: Handed) {
  const seen = new Set<string>();
  return handoffs
    .flatMap(({ history }) => history?.files ?? [])
    .filter(({ itemId, attachment }) => {
      if (deliveredItemIds.has(itemId) || seen.has(attachment.id)) return false;
      seen.add(attachment.id);
      return true;
    });
}

const MAX_SENT_IMAGES = 20;
const MAX_SENT_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * The newest images handed over, for the first prompt of an agent that can't open one at its path:
 * Antigravity reads files through this server, as text only.
 */
export const historyImagesFor = Effect.fn("agentd.historyImagesFor")(function* (
  driver: string,
  input: Handed,
) {
  if (driver !== "antigravity") return [];
  const fileSystem = yield* FileSystem.FileSystem;
  const images: Array<ChatAttachment> = [];
  let bytes = 0;
  for (const { attachment } of newFiles(input).toReversed()) {
    if (!isProviderNativeImageAttachment(attachment)) continue;
    const path = resolveAttachmentPath({ attachmentsDir: input.attachmentsDir, attachment });
    // One that is gone would fail the whole turn.
    if (path === null || !(yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false))))
      continue;
    bytes += attachment.sizeBytes;
    if (images.length === MAX_SENT_IMAGES || bytes > MAX_SENT_IMAGE_BYTES) break;
    images.unshift(attachment);
  }
  return images;
});

/**
 * What an agent has to know to open the files of the messages handed to it: where each one is
 * here, whether or not its message fits. At most `limit` bytes, the newest files first.
 */
export const historyFilesContext = Effect.fn("agentd.historyFilesContext")(function* (
  input: Handed & { readonly limit: number },
) {
  const fileSystem = yield* FileSystem.FileSystem;
  let room = input.limit;
  const fits = (text: string) => {
    room -= jsonBytes(text);
    return room >= 0;
  };
  const describe = Effect.fnUntraced(function* (attachment: ChatAttachment) {
    const path = resolveAttachmentPath({ attachmentsDir: input.attachmentsDir, attachment });
    const here =
      path !== null && (yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false)));
    if (!here) return `[Attached ${attachment.type} "${attachment.name}" is not on this machine.]`;
    return yield* providerMessageTextWithAttachmentPaths({
      text: "",
      attachments: [attachment],
      resolveAttachmentPath: () => path,
      resolveExtractedTextPath: (file) =>
        resolveExtractedTextPath(file).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
        ),
    });
  });

  const moved = input.handoffs.some(({ history }) =>
    history?.messages.some(({ runId, threadId }) => runId === null && isMovedThreadId(threadId)),
  );
  const head = moved && fits(MOVED) ? [MOVED] : [];
  const files = newFiles(input);
  const oldest = files[0];
  if (oldest === undefined) return head.join("\n");
  const older = `Older files are not listed. They are in ${input.attachmentsDir}, named ${parseThreadSegmentFromAttachmentId(oldest.attachment.id) ?? ""}-*.`;
  if (!fits(HEADING) || !fits(older)) return head.join("\n");
  const lines: Array<string> = [];
  for (const { itemId, attachment } of files.toReversed()) {
    const line = `${itemId}: ${yield* describe(attachment)}`;
    if (!fits(line)) break;
    lines.unshift(line);
  }
  return [...head, HEADING, ...(lines.length < files.length ? [older] : []), ...lines].join("\n");
});

/**
 * Whether an ACP call only reads files attached to messages, by every path it names. The person
 * sent them to the agent, so no access mode asks for that.
 */
export function readsAttachments(
  toolCall: {
    readonly kind?: string | null | undefined;
    readonly locations?: ReadonlyArray<{ readonly path: string }> | null | undefined;
    readonly rawInput?: unknown;
  },
  attachmentsDir: string,
): boolean {
  if (toolCall.kind !== "read") return false;
  const input = Predicate.isObject(toolCall.rawInput) ? toolCall.rawInput : {};
  const paths = [
    ...(toolCall.locations ?? []).map(({ path }) => path),
    ...[input.AbsolutePath, input.absolute_path].filter(Predicate.isString),
  ];
  const root = `${NodePath.resolve(attachmentsDir)}${NodePath.sep}`;
  return (
    paths.length > 0 &&
    paths.every((path) => NodePath.isAbsolute(path) && NodePath.resolve(path).startsWith(root))
  );
}
