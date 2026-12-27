// This computer's server for the folders outside Git and their copies (core#2185): it answers the
// app from the state a test sets, and keeps what the app asked.
import {
  type AgentdFolderSync,
  type AgentdFolderSyncAnswerDeletionInput,
  type AgentdFolderSyncCheck,
  type AgentdFolderSyncDeletionAnswered,
  AgentdFolderSyncError,
  AgentdFolderSyncId,
  type AgentdFolderSyncSave,
  type AgentdFolderSyncStarted,
  type AgentdFolderSyncStartInput,
  type AgentdFolderSyncUndoInput,
  type AgentdFolderSyncUndone,
} from "@t3tools/contracts/agentdFolderSync";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { FOLDER_ANSWERS_KEY } from "../src/components/agentd/folderSync.logic";
import { answerRpc, publishFolderSyncs } from "./fakeEnvironment";

const AT = DateTime.makeUnsafe("2026-12-23T10:00:00.000Z");

export const folderState = (
  projectId: ProjectId,
  copy: ScopedProjectRef | null,
  more: Partial<AgentdFolderSync> = {},
): AgentdFolderSync => ({
  folderId: AgentdFolderSyncId.make(`folder-of-${projectId}`),
  projectId,
  name: "client-docs",
  folder: "/home/me/client-docs",
  workspace: "cloud",
  copy,
  status: { state: "in_step" },
  inStepAt: AT,
  saves: [],
  deletions: [],
  stays: [],
  staysTotal: 0,
  staysThere: [],
  staysThereTotal: 0,
  notBack: { files: [], turnRunning: false },
  ...more,
});

export const folderSave = (
  saveId: string,
  more: Partial<AgentdFolderSyncSave> = {},
): AgentdFolderSyncSave => ({
  saveId,
  savedAt: AT,
  turns: [],
  files: [{ path: "quote.txt", change: "changed" }],
  filesTotal: 1,
  undo: "available",
  ...more,
});

type Waiting = Extract<AgentdFolderSync["status"], { readonly state: "waiting" }>;
export const folderWaiting = (
  reason: Waiting["reason"],
  files: ReadonlyArray<string> = [],
): Waiting => ({ state: "waiting", reason, files, since: AT });

const FOLDER_CHECK: AgentdFolderSyncCheck = {
  allowed: true,
  name: "client-docs",
  files: 12,
  bytes: 3_400_000,
  stays: [
    { path: ".env", reason: "credentials" },
    { path: "node_modules", reason: "packages" },
  ],
  staysTotal: 2,
};

export function fakeFolderSync(first: ReadonlyArray<AgentdFolderSync> = []) {
  let folders = [...first];
  const calls: string[] = [];
  const undos: AgentdFolderSyncUndoInput[] = [];
  const deletions: AgentdFolderSyncAnswerDeletionInput[] = [];
  const starts: AgentdFolderSyncStartInput[] = [];
  const control = {
    check: FOLDER_CHECK as AgentdFolderSyncCheck,
    /** Holds the answer to whether the folder can be copied. */
    checked: Promise.resolve(),
    /** Holds the answer to the step before a message. */
    upToDate: Promise.resolve(),
    ready: true,
    undone: (_input: AgentdFolderSyncUndoInput): AgentdFolderSyncUndone => ({
      kind: "undone",
      files: ["quote.txt"],
      left: [],
      waiting: [],
    }),
    answered: (input: AgentdFolderSyncAnswerDeletionInput): AgentdFolderSyncDeletionAnswered => ({
      deleted: input.paths,
      kept: [],
      waiting: [],
    }),
    start: (_input: AgentdFolderSyncStartInput): AgentdFolderSyncStarted | AgentdFolderSyncError =>
      new AgentdFolderSyncError({ reason: "failed", message: "No copy in this test." }),
  };
  const publish = (next: AgentdFolderSync[]) => {
    folders = next;
    publishFolderSyncs(folders);
  };
  const set = (folder: AgentdFolderSync) =>
    publish([...folders.filter((each) => each.folderId !== folder.folderId), folder]);
  const folderOf = (folderId: string) => folders.find((each) => each.folderId === folderId)!;
  const stack = new DisposableStack();
  const answer = <Input>(
    method: string,
    call: string,
    effect: (input: Input) => Effect.Effect<unknown, AgentdFolderSyncError>,
  ) =>
    stack.use(
      answerRpc(method, (input: Input) =>
        Effect.suspend(() => {
          calls.push(call);
          return effect(input);
        }),
      ),
    );
  answer(WS_METHODS.agentdFolderSyncCheck, "check", () =>
    Effect.promise(() => control.checked).pipe(Effect.map(() => control.check)),
  );
  answer(WS_METHODS.agentdFolderSyncStart, "start", (input: AgentdFolderSyncStartInput) => {
    starts.push(input);
    const started = control.start(input);
    return "folderId" in started ? Effect.succeed(started) : Effect.fail(started);
  });
  answer(
    WS_METHODS.agentdFolderSyncBringUpToDate,
    "up to date",
    ({ folderId }: { readonly folderId: string }) =>
      Effect.promise(() => control.upToDate).pipe(
        Effect.map(() => ({ ready: control.ready, folder: folderOf(folderId) })),
      ),
  );
  answer(WS_METHODS.agentdFolderSyncUndo, "undo", (input: AgentdFolderSyncUndoInput) => {
    undos.push(input);
    return Effect.sync(() => control.undone(input));
  });
  answer(
    WS_METHODS.agentdFolderSyncAnswerDeletion,
    "deletion",
    (input: AgentdFolderSyncAnswerDeletionInput) => {
      deletions.push(input);
      return Effect.sync(() => control.answered(input));
    },
  );
  answer(
    WS_METHODS.agentdFolderSyncForget,
    "forget",
    ({ folderId }: { readonly folderId: AgentdFolderSyncId }) =>
      Effect.sync(() => {
        publish(folders.filter((each) => each.folderId !== folderId));
        return {};
      }),
  );
  stack.defer(() => {
    publishFolderSyncs([]);
    localStorage.removeItem(FOLDER_ANSWERS_KEY);
    // As another window's change: an answer isn't the next test's.
    window.dispatchEvent(new StorageEvent("storage", { key: FOLDER_ANSWERS_KEY }));
  });
  publishFolderSyncs(folders);
  return {
    control,
    calls,
    undos,
    deletions,
    starts,
    set,
    [Symbol.dispose]: () => stack.dispose(),
  };
}
