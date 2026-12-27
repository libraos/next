import { useAtomValue } from "@effect/atom-react";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { agentdEnvironment } from "../../lib/agentdState";
import { readProject } from "../../state/entities";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { workspaceMachineAtom } from "./cloudAccounts";
import { companyCloudHere } from "./companyCloud";
import { folderPlanAtom } from "./folderSync";
import type { CloudFiles } from "./cloudRun.logic";

const NONE: ReadonlyMap<ProjectId, string> = new Map();
// Apart from the shell, which changes with every message of any thread.
const withoutRemoteAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) => get(environmentShell.stateValueAtom(environmentId)).withoutRemote ?? NONE,
  ).pipe(Atom.withLabel(`agentd-folders-without-remote:${environmentId}`)),
);

/** Whether only a Git is missing there; each read has the server look at the folder once more. */
const folderGitAtom = (project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">) =>
  agentdEnvironment.folderGit({
    environmentId: project.environmentId,
    input: { cwd: project.workspaceRoot },
  });

const cloudFilesAtom = Atom.family((key: string) => {
  const ref = parseScopedProjectKey(key);
  return Atom.make((get): CloudFiles => {
    const project = ref && get(environmentProjects.projectAtom(ref));
    if (!project) return "unread";
    if (project.repositoryIdentity != null || project.isScratch) return "go";
    // On no computer of the person's: the steps to Cloud say when they can't get there (core#2191).
    if (get(workspaceMachineAtom(project.environmentId))) return "go";
    // Which project is No project is in its server's settings.
    if (get(serverEnvironment.configValueAtom(project.environmentId)) === null) return "unread";
    if (get(withoutRemoteAtom(project.environmentId)).get(project.id) !== project.workspaceRoot) {
      const looked = get(folderGitAtom(project));
      return AsyncResult.isSuccess(looked) && looked.value.needsGit ? "needsGit" : "unread";
    }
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

/**
 * Has the folder's server look again and waits for what it finds, as Git may be there by now; still
 * "unread" when it hasn't said in time.
 */
export async function settleCloudFiles(ref: ScopedProjectRef): Promise<CloudFiles> {
  const files = readCloudFiles(ref);
  const project = readProject(ref);
  if ((files !== "unread" && files !== "needsGit") || project === null) return files;
  const looked = executeAtomQuery(appAtomRegistry, folderGitAtom(project), {
    refresh: true,
    reportFailure: false,
  });
  if (files === "needsGit")
    await Promise.race([looked, new Promise((resolve) => window.setTimeout(resolve, WAIT_MS))]);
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
export const CHAT_STAYS = {
  stay: msg(
    "This chat works on the files in this folder, and Cloud can’t open them, so it stays on this computer. If you use Git, publish the folder first, for example to GitHub.",
  ),
  needsGit: msg(
    "Cloud needs Git for this project, and Git isn’t installed on this computer, so the chat stays here. Install Git first, then continue in Cloud.",
  ),
};
