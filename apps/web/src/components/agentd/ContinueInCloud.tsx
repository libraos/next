import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ThreadHandoffQueuedMessage } from "@t3tools/contracts/rpc";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { CloudIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useLibraosCredits } from "../../lib/libraosGatewayState";
import { useThreadShell } from "../../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { threadHandoffEnvironment } from "../../state/threadHandoff";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ComposerControl } from "../chat/ComposerControl";
import { ComposerSurface } from "../chat/ComposerSurface";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { ComposerContextLabel } from "../ComposerContextLabel";
import { DialogWindow } from "../DialogWindow";
import { ProviderAuthenticationSection } from "../settings/ProviderAuthenticationSection";
import { ProviderSetupSection } from "../settings/ProviderSetupSection";
import { SettingsGroup } from "../settings/SettingsGroup";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { useReasonText } from "./amounts";
import { CloudAgreement } from "./CloudAgreement";
import { cloudEnvironmentAtom } from "./cloudAccounts";
import { cloudMachinesAtom } from "./cloudMachines";
import type { GitHubSignInNeededError } from "./cloudRun.logic";
import { CHAT_STAYS, useCloudFiles } from "./cloudFiles";
import { FolderSize, FolderStays } from "./FolderCopyDialog";
import { folderPlanAtom, folderStaysReason } from "./folderSync";
import { chatRuns } from "./cloudServer";
import {
  acceptSwitchAgreement,
  cancelCloudSwitch,
  chooseCloudModel,
  type CloudSwitchChoice,
  type CloudSwitchPhase,
  COMPANY_MODELS,
  confirmAgain,
  continueInCloud,
  goOnWithAccount,
  openCloudSwitch,
  retryCloudGitHub,
  useCanContinueInCloud,
  useCloudSwitchStore,
  workspaceModelAgents,
} from "./cloudSwitch";
import {
  accountLabel,
  type CloudModelChoice,
  cloudModelName,
  type CloudModelPlan,
  cloudModelPlan,
  type CloudModels,
  drawsLessInCloud,
  ownAccountName,
  ownAccountThere,
  usesOwnAccount,
} from "./cloudSwitch.logic";
import {
  CompanySignInButtons,
  CompanySignInDescription,
  CompanySignInTitle,
} from "./CompanySignIn";
import { queuedText, startQueuedAlong } from "./queuedAlong";
import { ApproveWorkspaceSignIn, cloudStepTitle } from "./useRunOnSend";
import {
  GitHubSignInOtherWays,
  useGitHubNeededText,
  WorkspaceGitHubSignIn,
} from "./WorkspaceGitHubSignIn";

/** On a chat of this computer, for an account on its company gateway; nothing for any other. */
export function ContinueInCloudButton({
  threadRef,
  layout,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly layout: "composer" | "panel";
}) {
  const offered = useCanContinueInCloud(threadRef);
  if (!offered) return null;
  const open = () => openCloudSwitch(threadRef);
  return layout === "panel" ? (
    <ThreadDetailsControl className="w-full" onClick={open}>
      <CloudIcon aria-hidden className="size-4 shrink-0" />
      <T>Continue in Cloud</T>
    </ThreadDetailsControl>
  ) : (
    <ComposerControl size="xs" onClick={open} data-composer-context-control>
      <CloudIcon aria-hidden className="size-3 shrink-0" />
      <ComposerContextLabel>
        <T>Continue in Cloud</T>
      </ComposerContextLabel>
    </ComposerControl>
  );
}

/** The button alone under the message box, for a chat whose strip there is hidden. */
export function ContinueInCloudStrip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  return (
    <ComposerSurface.ContextStrip className="gap-1 text-xs font-normal text-foreground/70 dark:text-muted-foreground">
      <ContinueInCloudButton threadRef={threadRef} layout="composer" />
    </ComposerSurface.ContextStrip>
  );
}

export function ContinueInCloudHost() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a move ends on the server, also with no dialog open
  useEffect(startQueuedAlong, []);
  const open = useCloudSwitchStore((state) => state.open);
  const shell = useThreadShell(open?.threadRef ?? null);
  if (open === null || shell === null) return null;
  return (
    <DialogWindow
      key={`${open.threadRef.environmentId}\n${open.threadRef.threadId}`}
      onWindowClosed={cancelCloudSwitch}
    >
      <ContinueInCloudDialog shell={shell} phase={open.phase} choice={open.choice} />
    </DialogWindow>
  );
}

/** The workspace the chat goes to, as far as it is known before the steps. */
function useCloudEnvironment() {
  const machines = useAtomValue(cloudMachinesAtom);
  const cloud = useAtomValue(cloudEnvironmentAtom);
  return cloud === null || machines.get(cloud)?.guessed === true ? undefined : cloud;
}

/**
 * Whether the workspace's server is from before a chat's files went along, and stays as it is
 * because a chat runs there: with none running it is updated before the move (core#2177).
 */
function useFilesStay() {
  const cloud = useCloudEnvironment();
  const older = useAtomValue(environmentPresentations.presentationsAtom, (presentations) => {
    const there = cloud === undefined ? undefined : presentations.get(cloud);
    return (
      there?.connection.phase === "connected" &&
      there.serverConfig !== null &&
      there.serverConfig.environment.capabilities.threadImportFiles !== true
    );
  });
  const busy = useAtomValue(environmentThreadShells.threadShellsAtom, (shells) =>
    shells.some((shell) => shell.environmentId === cloud && chatRuns(shell)),
  );
  return older && busy;
}

/** Keeps the providers, so the models a connected workspace offers are known before the steps. */
function useCloudModelPlan(shell: EnvironmentThreadShell, models: CloudModels) {
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const cloud = useCloudEnvironment();
  const here = providers.get(shell.environmentId) ?? [];
  const there =
    cloud !== undefined && readEnvironment(cloud)?.connection.phase === "connected"
      ? providers.get(cloud)
      : undefined;
  const plan =
    cloud === undefined || there === undefined
      ? null
      : cloudModelPlan({
          selection: shell.modelSelection,
          here: here.find((provider) => provider.instanceId === shell.modelSelection.instanceId),
          there,
          models,
          modelAgents: workspaceModelAgents(cloud),
        });
  return {
    here,
    // Nothing listed yet says nothing about what the gateway has.
    plan: plan?.kind === "missing" && plan.choices.length === 0 ? null : plan,
  };
}

function ContinueInCloudDialog({
  shell,
  phase,
  choice,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly phase: CloudSwitchPhase;
  readonly choice: CloudSwitchChoice;
}) {
  const gt = useGT();
  const messages = useMessages();
  const folder = scopeProjectRef(shell.environmentId, shell.projectId);
  const files = useCloudFiles(folder);
  const plan = useAtomValue(folderPlanAtom(folder, true));
  const reasonText = useReasonText();
  const navigate = useNavigate();
  const start = (next: CloudSwitchChoice) =>
    void continueInCloud(next, (threadRef) => {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      });
    });
  if (phase.kind === "agreement")
    return (
      <CloudAgreement
        engine={shell.environmentId}
        onAccept={(sha256) => acceptSwitchAgreement(shell.environmentId, sha256)}
        onClose={cancelCloudSwitch}
      />
    );
  const moving = phase.kind === "running" && phase.step === "move";
  const confirming = phase.kind === "running" && phase.step === "confirm";
  const company = () =>
    start({ ...COMPANY_MODELS, copyShown: choice.copyShown, queued: choice.queued });
  // Also when that was found only after they chose to continue: there is nothing to retry.
  const asks = phase.kind === "confirm" || phase.kind === "failed";
  // Asked for now, whatever was said about the folder's new chats before (core#2185).
  const stays = (files === "stay" || files === "copy") && plan.kind === "here" ? plan.why : null;
  const refused = !asks
    ? null
    : files === "needsGit"
      ? messages(CHAT_STAYS.needsGit)
      : stays === "unknown"
        ? messages(CHAT_STAYS.stay)
        : stays && folderStaysReason(stays);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancelCloudSwitch();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={!moving}>
        <DialogHeader>
          <DialogTitle>
            <T>Continue in Cloud</T>
          </DialogTitle>
          <DialogDescription>
            {refused !== null ? (
              refused
            ) : phase.kind === "signIn" ? (
              gt`The chat goes on there with the ${{ account: phase.account }} account your workspace is signed in to.`
            ) : phase.kind === "failed" ? (
              <T>The chat didn’t move. You can go on with it here.</T>
            ) : confirming ? (
              <T>
                Your cloud workspace didn’t answer, so the chat may already be there. You can close
                this: the chat opens in Cloud once that is known.
              </T>
            ) : (
              <T>
                This chat continues in Cloud with its messages and files. It can’t move back to this
                computer yet.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        {refused !== null ? (
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={cancelCloudSwitch}>
              <T>Close</T>
            </Button>
          </DialogFooter>
        ) : phase.kind === "confirm" ? (
          <Confirmation shell={shell} choice={choice} onStart={start} />
        ) : phase.kind === "model" ? (
          <ModelQuestion shell={shell} plan={phase.plan} />
        ) : phase.kind === "signIn" ? (
          <OwnAccount shell={shell} phase={phase} onCompany={company} />
        ) : phase.kind === "teamSignIn" ? (
          <>
            <DialogPanel>
              <div className="space-y-1 text-sm" aria-live="polite">
                <p>
                  <CompanySignInTitle waits="move" />
                </p>
                <p className="text-muted-foreground">
                  <CompanySignInDescription waits="move" />
                </p>
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button size="sm" variant="outline" onClick={cancelCloudSwitch}>
                <T>Close</T>
              </Button>
              <CompanySignInButtons size="sm" />
            </DialogFooter>
          </>
        ) : phase.kind === "github" ? (
          <GitHubNeeded engine={shell.environmentId} needed={phase.needed} />
        ) : phase.kind === "failed" ? (
          <>
            <DialogPanel>
              <p role="alert" className="text-destructive text-sm">
                {reasonText(phase.error)}
              </p>
              {phase.detail === undefined ? null : (
                <p className="mt-1 break-words text-muted-foreground text-xs">
                  {reasonText(phase.detail)}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button size="sm" variant="outline" onClick={cancelCloudSwitch}>
                <T>Close</T>
              </Button>
              {choice.models === "own" ? (
                <Button size="sm" variant="outline" onClick={company}>
                  <T>Use company models</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                onClick={() => (phase.sentMeanwhile ? confirmAgain() : start(choice))}
              >
                <T>Retry</T>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogPanel>
              <p className="flex items-center gap-2 text-sm" aria-live="polite">
                <Spinner size="sm" aria-hidden="true" />
                {phase.step === "link"
                  ? gt`Linking this computer to your workspace…`
                  : phase.step === "move"
                    ? gt`Moving the chat…`
                    : phase.step === "confirm"
                      ? gt`Checking whether the chat arrived…`
                      : phase.step === "ownModels"
                        ? gt`Waiting for your own account’s models…`
                        : cloudStepTitle(phase.step, gt)}
              </p>
              {phase.userCode === undefined ? null : (
                <p className="mt-2 text-muted-foreground text-sm">
                  <ApproveWorkspaceSignIn userCode={phase.userCode} />
                </p>
              )}
            </DialogPanel>
            {moving ? null : (
              <DialogFooter>
                {confirming ? (
                  <Button size="sm" variant="outline" onClick={cancelCloudSwitch}>
                    <T>Close</T>
                  </Button>
                ) : (
                  <Cancel />
                )}
              </DialogFooter>
            )}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

const Cancel = () => (
  <Button size="sm" variant="outline" onClick={cancelCloudSwitch}>
    <T>Cancel</T>
  </Button>
);

/** The copy that the chat's folder goes along as; null when it has none, or that isn't known yet. */
function useFolderCopy(shell: EnvironmentThreadShell) {
  const folder = scopeProjectRef(shell.environmentId, shell.projectId);
  const files = useCloudFiles(folder);
  const plan = useAtomValue(folderPlanAtom(folder, true));
  return (files === "stay" || files === "copy") && plan.kind === "copy" ? plan : null;
}

/** A folder without a Git remote: what is copied, and that changes come back to it (core#2185). */
function FolderGoesAlong({
  plan,
}: {
  readonly plan: NonNullable<ReturnType<typeof useFolderCopy>>;
}) {
  return (
    <div className="space-y-2">
      <p>
        {plan.ask === null ? (
          <T>
            The chat goes on in this folder’s copy in Cloud. What the agent changes there is saved
            back to the folder on this computer.
          </T>
        ) : (
          <T>
            This folder is copied to your cloud workspace, where the agent works on it. What it
            changes is saved back to the folder on this computer by itself.
          </T>
        )}
      </p>
      {plan.ask === null ? null : (
        <>
          <FolderSize check={plan.ask} />
          <FolderStays stays={plan.ask.stays} total={plan.ask.staysTotal} />
        </>
      )}
    </div>
  );
}

const SHOWN_QUEUED = 3;

/** The chat's messages not sent yet: they go to the message box there, and nothing sends them. */
function QueuedGoAlong({ queued }: { readonly queued: ReadonlyArray<ThreadHandoffQueuedMessage> }) {
  const gt = useGT();
  const count = queued.length;
  const texts = queued.map((message) => ({ id: message.messageId, text: queuedText(message) }));
  const more = count - SHOWN_QUEUED;
  return (
    <div className="space-y-1.5">
      <p>
        {gt`${plural(
          { count },
          {
            "=1": "This chat has a message that hasn’t been sent yet. Its text goes to the message box of the chat in Cloud, and you send it there.",
            other: part`This chat has ${{ count }} messages that haven’t been sent yet. Their text goes to the message box of the chat in Cloud, in this order, and you send it there.`,
          },
        )}`}
      </p>
      <ol
        aria-label={gt`Messages not sent yet`}
        className="space-y-1 border-border border-l-2 pl-2.5 text-muted-foreground"
      >
        {texts.slice(0, SHOWN_QUEUED).map(({ id, text }) => (
          <li key={id} className="line-clamp-2 break-words">
            {text === "" ? gt`No text, only attachments` : text.slice(0, 300)}
          </li>
        ))}
      </ol>
      {more > 0 ? (
        <p className="text-muted-foreground">
          {gt`${plural({ count: more }, { "=1": "and 1 more", other: part`and ${{ count: more }} more` })}`}
        </p>
      ) : null}
      {queued.some(({ attached }) => attached) ? (
        <p>
          <T>Attached images, files and quotes don’t go along. Add them again in Cloud.</T>
        </p>
      ) : null}
    </div>
  );
}

function Confirmation({
  shell,
  choice,
  onStart,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly choice: CloudSwitchChoice;
  readonly onStart: (choice: CloudSwitchChoice) => void;
}) {
  const gt = useGT();
  const [models, setModels] = useState<CloudModels>(choice.models);
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const { here, plan } = useCloudModelPlan(shell, models);
  const gateway = useLibraosCredits(shell.environmentId).data?.gateway;
  const own = usesOwnAccount(shell.modelSelection, here);
  const account = ownAccountName(
    here.find((provider) => provider.instanceId === shell.modelSelection.instanceId)?.driver,
  );
  const libraos = isLibraosGatewayInstanceId(shell.modelSelection.instanceId);
  // A model still to choose may be one that draws the same in both places.
  const goesOnWith = plan?.kind === "missing" ? picked : shell.modelSelection;
  const running = shell.runtime?.activeRunId != null;
  const filesStay = useFilesStay();
  const copy = useFolderCopy(shell);
  const { data: stays, isPending } = useEnvironmentQuery(
    threadHandoffEnvironment.stays({
      environmentId: shell.environmentId,
      input: { threadId: shell.id },
    }),
  );
  const queued = stays?.queued ?? [];
  // Something waits or runs in the chat: whether it is a message not sent yet is said first.
  const reading = isPending && shell.source.handoffBlocked === true;

  return (
    <>
      <DialogPanel>
        <div className="space-y-3 text-sm">
          {queued.length === 0 ? null : <QueuedGoAlong queued={queued} />}
          {copy === null ? null : <FolderGoesAlong plan={copy} />}
          {own ? (
            <RadioGroup
              aria-label={gt`Models to go on with`}
              value={models}
              onValueChange={(value) => {
                setModels(value as CloudModels);
                setPicked(null);
              }}
            >
              <Way
                value="company"
                title={gt`Company models`}
                detail={gt`No sign-in. From then on it uses your team’s plan.`}
              />
              <Way
                value="own"
                title={gt`My own account`}
                detail={gt`It stays on your ${{ account }} account and uses none of your team’s plan for models. The first time, you sign in there in your browser.`}
              />
            </RadioGroup>
          ) : libraos ? (
            gateway?.usageCounted === true &&
            goesOnWith !== null &&
            drawsLessInCloud(goesOnWith) ? (
              <p>
                <T>Uses less of your plan than on this computer.</T>
              </p>
            ) : null
          ) : (
            <p>
              <T>From then on it uses company models and your team’s plan.</T>
            </p>
          )}
          {plan === null ? null : (
            <PlanLine shell={shell} plan={plan} picked={picked} onPick={setPicked} />
          )}
          {stays?.olderMessages ? (
            <p>
              <T>
                This chat is long, so only its newest messages go along. The older ones stay on this
                computer.
              </T>
            </p>
          ) : null}
          {filesStay && (stays?.files || stays?.attachments) ? (
            <p>
              <T>
                The images and files of this chat stay on this computer, because your cloud
                workspace still runs an older LibraOS Next. It’s updated once no chat is running
                there. To take them along, wait for that, then continue.
              </T>
            </p>
          ) : stays?.attachments ? (
            <p>
              <T>
                Some images or files of this chat can’t go along. They stay on this computer, and
                the chat names them there.
              </T>
            </p>
          ) : null}
          {running ? (
            <p className="text-muted-foreground">
              <T>It moves once the reply it is writing is done.</T>
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Cancel />
        <Button
          size="sm"
          disabled={reading || (plan?.kind === "missing" && picked === null)}
          onClick={() =>
            onStart({
              models,
              picked,
              agent: plan?.kind === "same" ? plan.agent : null,
              account: null,
              copyShown: copy !== null,
              queued,
            })
          }
        >
          <T>Continue in Cloud</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function Way({
  value,
  title,
  detail,
}: {
  readonly value: CloudModels;
  readonly title: string;
  readonly detail: string;
}) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <Radio className="mt-0.5" value={value} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground text-xs">{detail}</span>
      </span>
    </label>
  );
}

const choiceKey = ({ selection }: CloudModelChoice) =>
  `${selection.instanceId}\n${selection.model}`;

/** What the model does there, when it isn't simply the same: another agent, or a choice. */
function PlanLine({
  shell,
  plan,
  picked,
  onPick,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly plan: CloudModelPlan;
  readonly picked: ModelSelection | null;
  readonly onPick: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  if (plan.kind === "same")
    return plan.agent === null ? null : (
      <p>
        {gt`Your company runs ${{ model: plan.choice.name }} in ${{ agent: plan.agent }}, so the chat goes on there.`}
      </p>
    );
  const { instanceId, model } = shell.modelSelection;
  const modelName = cloudModelName(
    readEnvironmentProviders(shell.environmentId)
      ?.find((provider) => provider.instanceId === instanceId)
      ?.models.find(({ slug }) => slug === model)?.name ?? model,
  );
  const chosen = plan.choices.find(
    ({ selection }) =>
      selection.instanceId === picked?.instanceId && selection.model === picked.model,
  );
  return (
    <div className="space-y-2">
      <p>{gt`${{ model: modelName }} isn’t available in Cloud. Choose a model to go on with.`}</p>
      <Select
        value={chosen === undefined ? "" : choiceKey(chosen)}
        onValueChange={(value) => {
          const next = plan.choices.find((each) => choiceKey(each) === value);
          if (next !== undefined) onPick(next.selection);
        }}
      >
        <SelectTrigger size="sm" aria-label={gt`Model to go on with`}>
          <SelectValue>
            {chosen === undefined ? gt`Choose a model` : `${chosen.name} · ${chosen.agent}`}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {plan.choices.map((each) => (
            <SelectItem key={choiceKey(each)} value={choiceKey(each)}>
              {`${each.name} · ${each.agent}`}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/** Asked once the workspace is ready, when the confirmation couldn't know it yet. */
function ModelQuestion({
  shell,
  plan,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly plan: CloudModelPlan;
}) {
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const selection = plan.kind === "same" ? plan.choice.selection : picked;
  return (
    <>
      <DialogPanel>
        <div className="text-sm">
          <PlanLine shell={shell} plan={plan} picked={picked} onPick={setPicked} />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Cancel />
        <Button
          size="sm"
          disabled={selection === null}
          onClick={() => {
            if (selection !== null) chooseCloudModel(selection);
          }}
        >
          <T>Continue</T>
        </Button>
      </DialogFooter>
    </>
  );
}

/** The workspace can't get the project's code yet: signing it in goes on with the move. */
function GitHubNeeded({
  engine,
  needed,
}: {
  readonly engine: EnvironmentId;
  readonly needed: GitHubSignInNeededError;
}) {
  const why = useGitHubNeededText(needed);
  return (
    <>
      <DialogPanel>
        <div className="space-y-3 text-sm">
          <p>{why}</p>
          <WorkspaceGitHubSignIn
            engine={engine}
            name={needed.workspace}
            another={needed.noAccess}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Cancel />
        <GitHubSignInOtherWays
          engine={engine}
          name={needed.workspace}
          size="sm"
          onRetry={retryCloudGitHub}
        />
      </DialogFooter>
    </>
  );
}

/** The workspace's sign-in to the person's own account: missing, or one this computer doesn't use. */
function OwnAccount({
  shell,
  phase,
  onCompany,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly phase: Extract<CloudSwitchPhase, { kind: "signIn" }>;
  readonly onCompany: () => void;
}) {
  const gt = useGT();
  const { instanceId } = shell.modelSelection;
  const here = useAtomValue(providersIgnoringCheckedAtAtom(shell.environmentId), (providers) =>
    providers.find((candidate) => candidate.instanceId === instanceId),
  );
  const there = useAtomValue(providersIgnoringCheckedAtAtom(phase.environmentId), (providers) =>
    providers.find((candidate) => candidate.instanceId === phase.instanceId),
  );
  const state = there === undefined ? "signedOut" : ownAccountThere(here?.auth, there.auth);
  const other = state === "other" || state === "unclear" ? there : undefined;
  const { account } = phase;
  return (
    <>
      <DialogPanel>
        {other === undefined ? (
          <p className="mb-3 text-sm">
            {gt`Sign in to your ${{ account }} account in your workspace.`}
          </p>
        ) : (
          <div className="mb-3 space-y-2 text-sm">
            <p>
              {state === "other"
                ? gt`Your workspace is signed in to another ${{ account }} account than this computer. Go on with it, or change the account.`
                : gt`Your workspace is signed in to ${{ account }}, but it isn’t clear whether that is the account this computer uses. Go on with it, or change the account.`}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">
                <T>This computer</T>
              </dt>
              <dd className="min-w-0 break-words">{accountLabel(here?.auth) ?? gt`Not known`}</dd>
              <dt className="text-muted-foreground">
                <T>Your workspace</T>
              </dt>
              <dd className="min-w-0 break-words">{accountLabel(other.auth) ?? gt`Not known`}</dd>
            </dl>
          </div>
        )}
        {there === undefined ? null : (
          <WorkspaceSignIn environmentId={phase.environmentId} provider={there} />
        )}
      </DialogPanel>
      <DialogFooter>
        <Cancel />
        <Button size="sm" variant="outline" onClick={onCompany}>
          <T>Use company models</T>
        </Button>
        {other === undefined ? null : (
          <Button size="sm" onClick={() => goOnWithAccount(other.auth)}>
            <T>Go on with this account</T>
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** The workspace's own sign-in, as its provider settings show it; nothing of this computer's goes. */
function WorkspaceSignIn({
  environmentId,
  provider,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const shared = {
    environmentId,
    environmentLabel: gt`Cloud`,
    instanceId: provider.instanceId,
    provider,
    readOnly: false,
  };
  return (
    <SettingsGroup variant="plain">
      {provider.setup?.canInstall ? (
        <ProviderSetupSection
          {...shared}
          enabled={provider.enabled}
          onEnable={() => undefined}
          displayName={provider.displayName ?? provider.driver}
        />
      ) : (
        <ProviderAuthenticationSection {...shared} />
      )}
    </SettingsGroup>
  );
}
