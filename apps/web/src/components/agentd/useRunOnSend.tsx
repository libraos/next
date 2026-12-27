import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { CircleAlertIcon, CloudIcon, FileTextIcon, FolderIcon } from "lucide-react";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, Var } from "gt-react";
import { useEffect } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentLabel, usePrimaryEnvironmentId } from "../../state/environments";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { GitHubIcon } from "../Icons";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { useReasonText } from "./amounts";
import { CloudAgreement } from "./CloudAgreement";
import {
  acceptAgreement,
  chooseOwnCloud,
  type CloudRunProgress,
  draftPlace,
  finishRunOn,
  goOn,
  holdRunOnSend,
  lacksAgentHere,
  leaveFilesHere,
  type RunOnEnd,
  type RunOnSent,
  setRunOnTarget,
  showAgreement,
  startRunOn,
  stopRunOn,
  useRunOnStore,
  useRunOnTarget,
} from "./cloudRun";
import { filesStayThere } from "./cloudRun.logic";
import type { ModelSelections, SendsTo } from "./cloudWake";
import { pickedModel } from "./ownGatewayDefault";
import { FolderCopyCount, FolderCopyQuestion } from "./FolderCopyDialog";
import { folderPlanAtom, folderStaysLine, keepFolderAnswer } from "./folderSync";
import type { FolderPlan } from "./folderSync.logic";
import { OwnChoiceButtons, OwnChoiceTitle } from "./CompanyOwnChoice";
import {
  CompanySignInButtons,
  CompanySignInDescription,
  CompanySignInTitle,
} from "./CompanySignIn";
import {
  GitHubNeededNotice,
  GitHubSignInButtons,
  GitHubSignInOtherWays,
} from "./WorkspaceGitHubSignIn";

const NONE = undefined;
const NO_PLAN = Atom.make<FolderPlan>({ kind: "unread" }).pipe(
  Atom.withLabel("agentd-folder-plan:none"),
);
/** Goes out with the model the composer shows once the chat is back on its machine. */
const AS_SHOWN: RunOnSent = { selection: null, sentTo: { choice: null, models: [] } };

/**
 * Sending a draft whose Run on is Cloud, or a machine without the project, first gets that ready,
 * with a progress line in the composer; the draft then goes out as usual, to the models it was
 * sent to (`selections`, `sendsTo`, as the wake's queue checks them). `ready` says the composer can
 * send now; `send` sends the draft as it stands; `changed`, why it waits for another Send.
 */
export function useRunOnSend(input: {
  readonly draftId: DraftId | null;
  readonly project: EnvironmentProject | null;
  readonly selections: ModelSelections;
  readonly sendsTo: SendsTo;
  readonly ready: boolean;
  readonly send: () => void;
  readonly changed: (end: Exclude<RunOnEnd, "ready">) => void;
}): {
  /** Takes the Send when a target must get ready first; `selection` is the model it sends with. */
  readonly intercept: (selection: ModelSelection | null) => boolean;
  readonly bannerItem: ComposerBannerStackItem | null;
} {
  const { draftId, project, selections, sendsTo, ready, send, changed } = input;
  const gt = useGT();
  const reasonText = useReasonText();
  const engine = usePrimaryEnvironmentId();
  const { sendsTo: pending, company, files, filesStay } = useRunOnTarget(draftId);
  const progress = useRunOnStore((state) => (draftId === null ? NONE : state.progress[draftId]));
  const resend = useRunOnStore((state) => state.resend);
  const sending = draftId !== null && resend === draftId;
  const plan = useAtomValue(
    project === null || !filesStay || files !== "stay"
      ? NO_PLAN
      : folderPlanAtom(scopeProjectRef(project.environmentId, project.id), false),
  );
  const projectMachine = project?.environmentId ?? null;
  const otherMachine = useEnvironmentLabel(projectMachine === engine ? null : projectMachine);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the held draft once it points at the machine that now has the project and the composer can send
  useEffect(() => {
    if (draftId === null || !sending) return;
    // The composer is never ready with a model its machine lacks, so nothing waits for that.
    if (!ready && !lacksAgentHere(draftId, sendsTo())) return;
    const end = finishRunOn(draftId, {
      choice: appAtomRegistry.get(selections),
      models: sendsTo(),
    });
    if (end === "ready") send();
    else changed(end);
  }, [changed, draftId, ready, selections, send, sending, sendsTo]);

  // Retry (send null) only gets the target ready: a new Send goes out from there (core#2082).
  const start = (send: RunOnSent | null) => {
    if (draftId !== null && project !== null)
      void startRunOn({ draftId, engine, source: project, send });
  };
  const sentNow = () => ({ choice: appAtomRegistry.get(selections), models: sendsTo() });
  const intercept = (selection: ModelSelection | null) => {
    if (draftId === null || project === null) return false;
    const send = { selection, sentTo: sentNow() };
    // A new Send replaces the one that waits for the person, who may have done it by now.
    const waits =
      progress !== undefined &&
      ["agreement", "github", "files", "copyAsk", "signIn", "ownChoice"].includes(progress.step);
    if (progress !== undefined && progress.error === undefined && !waits) {
      holdRunOnSend(draftId, send);
      return true;
    }
    if (pending === undefined) return false;
    start(send);
    return true;
  };

  /** The message as the box shows it now. */
  const sendShown = () => {
    const sentTo = sentNow();
    start({ selection: sentTo.models[0] ?? null, sentTo });
  };
  const runHere = () => {
    if (draftId === null) return;
    // A default that Cloud only showed is what the person saw as they chose: it goes back to this
    // computer as a picked model does, never as this computer's own default.
    const [shown] = sendsTo();
    if (shown?.model && !pickedModel(draftId, appAtomRegistry.get(selections)))
      useComposerDraftStore
        .getState()
        .setModelSelection(draftId, shown, { explicit: true, replaceOptions: true });
    setRunOnTarget(draftId, null);
    start(AS_SHOWN);
  };

  if (draftId === null) return { intercept, bannerItem: null };
  const signsIn = pending?.kind === "cloud" && pending.company && company.state === "signIn";
  if (progress === undefined ? signsIn : progress.step === "signIn" && !progress.error) {
    const waits = progress === undefined ? "chat" : "message";
    return {
      intercept,
      bannerItem: {
        id: "run-on-sign-in",
        variant: "info",
        icon: <CloudIcon className="size-4" aria-hidden="true" />,
        title: (
          <span aria-live="polite">
            <CompanySignInTitle waits={waits} />
          </span>
        ),
        description: <CompanySignInDescription waits={waits} />,
        actions: <CompanySignInButtons />,
      },
    };
  }
  const runHereButton = (
    <Button
      size="xs"
      variant="outline"
      onPointerDown={(event) => event.preventDefault()}
      onClick={runHere}
    >
      {otherMachine === null ? gt`Run on this computer` : gt`Run on ${{ machine: otherMachine }}`}
    </Button>
  );
  if (progress === undefined) {
    // The person's own choice for the folder needs no reason.
    const line =
      files === "needsGit"
        ? otherMachine === null
          ? gt`Runs on this computer, because Cloud needs Git for this project and Git isn’t installed here.`
          : gt`Runs on ${{ machine: otherMachine }}, because Cloud needs Git for this project and Git isn’t installed there.`
        : otherMachine === null
          ? folderStaysLine(plan.kind === "here" ? plan.why : "unknown")
          : gt`Runs on ${{ machine: otherMachine }}, because Cloud can’t open the files in this folder.`;
    return {
      intercept,
      bannerItem:
        filesStay && line !== null
          ? {
              id: "run-on-files-stay",
              variant: "info",
              icon: <FolderIcon className="size-4" aria-hidden="true" />,
              title: line,
            }
          : null,
    };
  }
  if (progress.step === "ownChoice" && engine !== null)
    return {
      intercept,
      bannerItem: {
        id: "run-on-own-choice",
        variant: "info",
        icon: <CloudIcon className="size-4" aria-hidden="true" />,
        title: (
          <span aria-live="polite">
            <OwnChoiceTitle environmentId={engine} />
          </span>
        ),
        actions: (
          <OwnChoiceButtons
            environmentId={engine}
            onOwnCloud={() => {
              if (chooseOwnCloud(draftId)) sendShown();
            }}
            runHere={runHereButton}
          />
        ),
      },
    };
  if (progress.step === "copyAsk" && project !== null)
    return {
      intercept,
      bannerItem: {
        id: "run-on-copy",
        variant: "info",
        icon: <FolderIcon className="size-4" aria-hidden="true" />,
        title: <span aria-live="polite">{gt`Not sent yet: waiting for your answer`}</span>,
        actions: (
          <FolderCopyQuestion
            folder={scopeProjectRef(project.environmentId, project.id)}
            onCopy={() => {
              keepFolderAnswer(project, "copy");
              goOn(draftId);
            }}
            onHere={() => {
              keepFolderAnswer(project, "here");
              runHere();
            }}
            onClose={() => stopRunOn(draftId)}
          />
        ),
      },
    };
  if (progress.elsewhere !== undefined) {
    const { place, workspace } = progress.elsewhere;
    // Moved to another project, or its workspace can be used again: nothing to ask any more.
    if (pending?.kind !== "cloud" || place !== draftPlace(draftId))
      return { intercept, bannerItem: null };
    return {
      intercept,
      bannerItem: {
        id: "run-on-elsewhere",
        variant: "info",
        icon: <CloudIcon className="size-4" aria-hidden="true" />,
        title: <span aria-live="polite">{elsewhereTitle(workspace, gt)}</span>,
        actions: (
          <Button
            size="xs"
            variant="outline"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              leaveFilesHere(draftId);
              sendShown();
            }}
          >
            <T>Send without a project</T>
          </Button>
        ),
      },
    };
  }
  if (progress.step === "files") {
    const { why } = progress;
    // Moved to a project Cloud can open, or published meanwhile: there is nothing to ask any more.
    if (!filesStayThere(files) && (why === undefined || files === "go"))
      return { intercept, bannerItem: null };
    return {
      intercept,
      bannerItem: {
        id: "run-on-files",
        variant: "info",
        icon: <FolderIcon className="size-4" aria-hidden="true" />,
        title: (
          <span aria-live="polite">
            {why?.failed
              ? gt`Not sent yet: couldn’t copy this folder to Cloud`
              : files === "needsGit"
                ? gt`Not sent yet: Cloud needs Git for this project`
                : otherMachine === null
                  ? gt`Not sent yet: this folder’s files stay on this computer`
                  : gt`Not sent yet: this folder’s files stay on ${{ machine: otherMachine }}`}
          </span>
        ),
        description:
          why?.text ??
          (files === "needsGit"
            ? otherMachine === null
              ? gt`Git isn’t installed on this computer. Install it, then send your message again.`
              : gt`Git isn’t installed on ${{ machine: otherMachine }}. Install it there, then send your message again.`
            : gt`Cloud can’t open them.`),
        actions: (
          <>
            {why?.failed ? (
              <Button
                size="xs"
                variant="outline"
                onPointerDown={(event) => event.preventDefault()}
                onClick={sendShown}
              >
                <T>Try again</T>
              </Button>
            ) : null}
            {runHereButton}
            {why?.failed ? null : (
              <Button
                size="xs"
                variant="outline"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  leaveFilesHere(draftId);
                  sendShown();
                }}
              >
                <T>Send without the files</T>
              </Button>
            )}
          </>
        ),
      },
    };
  }
  if (progress.step === "agreement" && engine !== null)
    return {
      intercept,
      bannerItem: {
        id: "run-on-agreement",
        variant: "info",
        icon: <FileTextIcon className="size-4" aria-hidden="true" />,
        title: <span aria-live="polite">{stepTitle(progress, true, gt)}</span>,
        actions: (
          <>
            <Button
              size="xs"
              variant="outline"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => showAgreement(draftId, true)}
            >
              <T>Read the agreement</T>
            </Button>
            {progress.declined ? null : (
              <CloudAgreement
                engine={engine}
                onAccept={(sha256) => acceptAgreement(draftId, engine, sha256)}
                onClose={() => showAgreement(draftId, false)}
              />
            )}
          </>
        ),
      },
    };
  const { needed } = progress;
  if (progress.step === "github" && needed !== undefined && engine !== null)
    return {
      intercept,
      bannerItem: {
        id: "run-on-github",
        variant: "info",
        icon: <GitHubIcon className="size-4" aria-hidden="true" />,
        title: <GitHubNeededNotice engine={engine} needed={needed} part="title" />,
        description: <GitHubNeededNotice engine={engine} needed={needed} part="description" />,
        actions: (
          <>
            <GitHubSignInButtons
              engine={engine}
              name={needed.workspace}
              another={needed.noAccess}
            />
            <GitHubSignInOtherWays
              engine={engine}
              name={needed.workspace}
              size="xs"
              onRetry={() => goOn(draftId)}
            />
          </>
        ),
      },
    };
  const failed = progress.error;
  const cloud = progress.cloud ?? pending?.kind === "cloud";
  return {
    intercept,
    bannerItem: {
      id: "run-on-progress",
      variant: failed ? "error" : "info",
      icon: failed ? (
        <CircleAlertIcon className="size-4" aria-hidden="true" />
      ) : (
        <Spinner size="xs" aria-hidden="true" />
      ),
      title: <span aria-live="polite">{stepTitle(progress, cloud, gt)}</span>,
      ...(failed
        ? {
            description: `${reasonText(failed)} ${
              cloud
                ? gt`Your message wasn’t sent. Choose Retry, then press Send again once your workspace is ready.`
                : gt`Your message wasn’t sent. Choose Retry, then press Send again once the project is there.`
            }`,
          }
        : progress.step === "copy" && project !== null
          ? {
              description: (
                <FolderCopyCount folder={scopeProjectRef(project.environmentId, project.id)} />
              ),
            }
          : progress.userCode
            ? {
                description: <ApproveWorkspaceSignIn userCode={progress.userCode} />,
              }
            : {}),
      ...(failed
        ? {
            actions: (
              <>
                {progress.step === "folder" ? runHereButton : null}
                <Button
                  size="xs"
                  variant="outline"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => start(null)}
                >
                  <T>Retry</T>
                </Button>
              </>
            ),
          }
        : {}),
    },
  };
}

export function ApproveWorkspaceSignIn({ userCode }: { readonly userCode: string }) {
  return (
    <T>
      Approve the workspace’s sign-in in your browser. Check that it shows{" "}
      <span className="font-mono">
        <Var>{userCode}</Var>
      </span>
      .
    </T>
  );
}

function elsewhereTitle(
  workspace: NonNullable<CloudRunProgress["elsewhere"]>["workspace"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (workspace) {
    case "anothers":
      return gt`Not sent yet: this project is in another account’s cloud workspace`;
    case "own":
      return gt`Not sent yet: this project is in another of your cloud workspaces`;
    case "gone":
      return gt`Not sent yet: this project’s cloud workspace can’t be used from here now`;
  }
}

function stepTitle(
  progress: CloudRunProgress,
  cloud: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  if (progress.error !== undefined)
    return cloud
      ? gt`Couldn’t start the thread in your cloud workspace`
      : gt`Couldn’t add the project to that machine`;
  if (progress.step === "agreement")
    return gt`Not sent: Cloud needs you to accept the LibraOS Engine agreement`;
  // All but the last have notices of their own.
  if (
    progress.step === "files" ||
    progress.step === "copyAsk" ||
    progress.step === "github" ||
    progress.step === "signIn" ||
    progress.step === "ownChoice" ||
    progress.step === "send"
  )
    return gt`Sending…`;
  return cloudStepTitle(progress.step, gt);
}

/** One of the steps that get a cloud workspace ready, in words. */
export function cloudStepTitle(
  step: Exclude<
    CloudRunProgress["step"],
    "agreement" | "files" | "copyAsk" | "github" | "signIn" | "ownChoice" | "send"
  >,
  gt: ReturnType<typeof useGT>,
): string {
  switch (step) {
    case "copy":
      return gt`Copying the folder to Cloud…`;
    case "folder":
      return gt`Checking whether Cloud can open the files in this folder…`;
    case "account":
      return gt`Asking LibraOS where your chats run…`;
    case "company":
      return gt`Setting up your company gateway on this computer…`;
    case "workspace":
      return gt`Starting your cloud workspace…`;
    case "open":
      return gt`Opening a cloud workspace for you…`;
    case "wake":
      return gt`Waking your cloud workspace…`;
    case "connect":
      return gt`Connecting your cloud workspace…`;
    case "approve":
      return gt`Waiting for you to approve the workspace’s sign-in…`;
    case "project":
      return gt`Getting the project ready there…`;
    case "models":
      return gt`Waiting for your own gateway’s models…`;
  }
}
