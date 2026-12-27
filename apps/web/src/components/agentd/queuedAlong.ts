import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { rereadQuery } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadHandoffQueuedMessage } from "@t3tools/contracts/rpc";
import {
  replaceComposerContextReferences,
  stripAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useComposerDraftStore } from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { threadHandoffEnvironment } from "../../state/threadHandoff";
import { environmentThreadShells } from "../../state/threads";
import { storedAtom } from "./storedAtom";

// Continue in Cloud with messages not sent yet (core#2258): the server moves the chat without them,
// and this app puts their text in the message box there. A move can outlast its dialog, and the
// app, while a reply is still being written, so what is owed is kept in storage until then.

const OwedTexts = Schema.Record(
  Schema.String,
  Schema.Struct({
    /** The chat's move before this one, which says nothing of it. */
    earlier: Schema.NullOr(Schema.String),
    /** This move, once its server answered: a later one owes nothing. */
    move: Schema.optionalKey(Schema.String),
    texts: Schema.Array(Schema.String),
  }),
);
type OwedTexts = typeof OwedTexts.Type;
const KEY = "libraos:queued-along:v1";
const NONE: OwedTexts = {};
const owedAtom = storedAtom(KEY, NONE, OwedTexts);

const owedNow = () => readLocalStorageValue(KEY, NONE, OwedTexts);

function forget(key: string) {
  if (owedNow()[key] === undefined) return;
  writeLocalStorageValue(KEY, ({ [key]: _done, ...others }: OwedTexts) => others, NONE, OwedTexts);
}

/** The text as the message box there can hold it: what was attached to it goes by its name. */
export const queuedText = ({ text }: Pick<ThreadHandoffQueuedMessage, "text">) =>
  replaceComposerContextReferences(
    stripAttachmentOnlyBootstrapPrompt(text),
    ({ label }) => label,
  ).trim();

/** Called before the move starts, as its answer can be lost. */
export function owesQueuedText(
  threadRef: ScopedThreadRef,
  earlier: string | undefined,
  queued: ReadonlyArray<ThreadHandoffQueuedMessage>,
) {
  const key = scopedThreadKey(threadRef);
  if (queued.length === 0) return forget(key);
  writeLocalStorageValue(
    KEY,
    (owed) => ({ ...owed, [key]: { earlier: earlier ?? null, texts: queued.map(queuedText) } }),
    NONE,
    OwedTexts,
  );
}

/** The server took the move on: from now on only that one takes the text along. */
export const queuedTextGoesWith = (threadRef: ScopedThreadRef, move: string) =>
  writeLocalStorageValue(
    KEY,
    (owed) => {
      const key = scopedThreadKey(threadRef);
      return owed[key] === undefined ? owed : { ...owed, [key]: { ...owed[key], move } };
    },
    NONE,
    OwedTexts,
  );

/** The chat didn't move: its messages are still in its queue here. */
export const keepsQueuedText = (threadRef: ScopedThreadRef) => forget(scopedThreadKey(threadRef));

async function bring(key: string, from: ScopedThreadRef, to: ScopedThreadRef) {
  // Changed or removed while the move waited, the queue says so.
  const stays = threadHandoffEnvironment.stays({
    environmentId: from.environmentId,
    input: { threadId: from.threadId },
  });
  const queued = (await Effect.runPromise(rereadQuery(appAtomRegistry, stays, "5 seconds")))
    ?.queued;
  const owed = owedNow()[key];
  // Another window of this app was first.
  if (owed === undefined) return;
  forget(key);
  const store = useComposerDraftStore.getState();
  // The chat's own unsent text moves only into an empty box, so it goes before the queue's.
  store.moveComposerContent(from, to);
  const texts = [
    ...(queued?.map(queuedText) ?? owed.texts),
    useComposerDraftStore.getState().getComposerDraft(to)?.prompt ?? "",
  ].filter((text) => text.trim() !== "");
  if (texts.length > 0) store.setPrompt(to, texts.join("\n\n"));
}

/** Watches the chats whose queued text this app owes, until the returned function is called. */
export function startQueuedAlong(): () => void {
  const endedAtom = Atom.make((get) => {
    const ended: Array<{
      readonly key: string;
      readonly from: ScopedThreadRef;
      /** Null when the chat stayed. */
      readonly to: ScopedThreadRef | null;
    }> = [];
    for (const [key, { earlier, move }] of Object.entries(get(owedAtom))) {
      const from = parseScopedThreadKey(key);
      if (from === null) continue;
      const handoff = get(environmentThreadShells.threadShellAtom(from))?.handoff;
      if (handoff == null || handoff.handoffId === earlier) continue;
      if (handoff.state === "failed" || (move !== undefined && handoff.handoffId !== move))
        ended.push({ key, from, to: null });
      else if (handoff.state === "departed")
        ended.push({ key, from, to: scopeThreadRef(handoff.environmentId, handoff.threadId) });
    }
    return ended;
  });
  const bringing = new Set<string>();
  return appAtomRegistry.subscribe(
    endedAtom,
    (ended) => {
      for (const { key, from, to } of ended) {
        if (to === null) forget(key);
        else if (!bringing.has(key)) {
          bringing.add(key);
          void bring(key, from, to).finally(() => bringing.delete(key));
        }
      }
    },
    { immediate: true },
  );
}
