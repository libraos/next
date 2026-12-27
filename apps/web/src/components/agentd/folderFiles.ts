import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";

import { useRemoteOpenResolution } from "../../remoteOpen";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "../preview/fileExplorerLabel";
import { copiedPathHere } from "./folderSync.logic";
import { useFolderPlaceOfChat } from "./folderSync";

/**
 * In a chat of a folder's copy, a file opens from the folder on this computer: that is the one the
 * person has and goes on with (core#2185). Null in any other chat, and in a browser elsewhere.
 */
export function useFilesOfFolderChat(thread: ScopedThreadRef | null) {
  const gt = useGT();
  const resolve = useMessages();
  const place = useFolderPlaceOfChat(thread);
  const environmentId = place?.environmentId ?? null;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const remote = useRemoteOpenResolution(environmentId);
  const opens = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.availableEditors.includes("file-manager") === true,
  );
  const revealKind = useAtomValue(serverEnvironment.configValueAtom(environmentId), (config) =>
    config?.shellRevealInFileManager === true
      ? (config.shellRevealInFileManagerKind ?? config.environment.platform.os)
      : null,
  );
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  if (
    place === null ||
    !allowed ||
    !opens ||
    !remote.isResolved ||
    remote.state.mode !== "local-exec"
  )
    return null;
  const run = async (path: string, reveal: boolean) => {
    const here = copiedPathHere({ ...place, path });
    if (here === null)
      return AsyncResult.failure<void, Error>(
        Cause.fail(new Error(gt`This file isn’t in the folder on this computer.`)),
      );
    return openInEditor({
      environmentId: place.environmentId,
      input: {
        cwd: here,
        editor: "file-manager",
        position: {},
        ...(reveal ? { reveal: true } : {}),
      },
    });
  };
  return {
    openLabel: gt`Open on this computer`,
    open: (path: string) => run(path, false),
    revealLabel:
      revealKind === null
        ? undefined
        : revealKind === "finder" || revealKind === "file-explorer" || revealKind === "files"
          ? revealInFileExplorerLabelForKind(revealKind, resolve)
          : revealInFileExplorerLabelForOs(revealKind, resolve),
    reveal: (path: string) => run(path, true),
  };
}
