import { useAtomValue } from "@effect/atom-react";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { cloudMachinesAtom } from "./cloudMachines";
import { companyCloudHere } from "./companyCloud";
import { folderPlanAtom } from "./folderSync";
import type { CloudFiles } from "./cloudRun.logic";

const NONE: ReadonlySet<string> = new Set();
// Apart from the shell, which changes with every message of any thread.
const withoutRemoteAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) => get(environmentShell.stateValueAtom(environmentId)).withoutRemote ?? NONE,
  ).pipe(Atom.withLabel(`agentd-folders-without-remote:${environmentId}`)),
);

const cloudFilesAtom = Atom.family((key: string) => {
  const ref = parseScopedProjectKey(key);
  return Atom.make((get): CloudFiles => {
    const project = ref && get(environmentProjects.projectAtom(ref));
    if (!project) return "unread";
    if (project.repositoryIdentity != null || project.isScratch) return "go";
    // Not a folder of the person's: a new chat beside one in a workspace starts in Cloud as before.
    if (get(cloudMachinesAtom).has(project.environmentId)) return "go";
    // Which project is No project is in its server's settings.
    if (get(serverEnvironment.configValueAtom(project.environmentId)) === null) return "unread";
    if (!get(withoutRemoteAtom(project.environmentId)).has(project.workspaceRoot)) return "unread";
    // Only a company's default reads this for a new chat; a picked Cloud asks as it is sent.
    if (get(companyCloudHere()).state === "none") return "stay";
    const plan = get(
      folderPlanAtom({ environmentId: project.environmentId, projectId: project.id }, false),
    );
    return plan.kind === "copy" ? "copy" : plan.kind === "here" ? "stay" : "unread";
  }).pipe(Atom.withLabel(`agentd-cloud-files:${key}`));
});
const noFolderAtom = Atom.make<CloudFiles>("unread").pipe(Atom.withLabel("agentd-cloud-files:off"));

const atomOf = (ref: ScopedProjectRef | null) =>
  ref === null ? noFolderAtom : cloudFilesAtom(scopedProjectKey(ref));

export const useCloudFiles = (ref: ScopedProjectRef | null) => useAtomValue(atomOf(ref));

export const readCloudFiles = (ref: ScopedProjectRef | null) => appAtomRegistry.get(atomOf(ref));

const WAIT_MS = 20_000;

/** Waits until the folder's server has looked for its remote; still "unread" when it hasn't in time. */
export async function settleCloudFiles(ref: ScopedProjectRef): Promise<CloudFiles> {
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom: atomOf(ref),
    predicate: (files) => files !== "unread",
    timeoutMs: WAIT_MS,
  });
  return readCloudFiles(ref);
}

export const cloudFilesUnread = () =>
  m(
    msg(
      "LibraOS Next couldn’t check yet whether Cloud can open the files in this folder. Try again in a moment, or keep the chat on this computer.",
    ),
  );

/** Why a started chat can't continue in Cloud. */
export const CHAT_STAYS = msg(
  "This chat works on the files in this folder, and Cloud can’t open them, so it stays on this computer. If you use Git, publish the folder first, for example to GitHub.",
);
