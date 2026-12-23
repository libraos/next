import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type EnvironmentId,
  isLibraosGatewayInstanceId,
  type ModelSelection,
  type ProviderInstanceId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CloudIcon } from "lucide-react";
import { useState } from "react";

import { useLibraosCredits } from "../../lib/libraosGatewayState";
import { useProject, useThreadShell } from "../../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ComposerControl } from "../chat/ComposerControl";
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
import { CloudAgreement } from "./CloudAgreement";
import { cloudMachinesAtom } from "./cloudMachines";
import { remoteUrlOf } from "./cloudRun";
import {
  acceptSwitchAgreement,
  cancelCloudSwitch,
  chooseCloudModel,
  type CloudSwitchChoice,
  type CloudSwitchPhase,
  continueInCloud,
  openCloudSwitch,
  useCanContinueInCloud,
  useCloudSwitchStore,
  workspaceModelAgents,
} from "./cloudSwitch";
import {
  type CloudModelChoice,
  type CloudModelPlan,
  cloudModelPlan,
  type CloudModels,
  drawsLessInCloud,
  ownAccountName,
  usesOwnAccount,
} from "./cloudSwitch.logic";
import { ApproveWorkspaceSignIn, cloudStepTitle } from "./useRunOnSend";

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

export function ContinueInCloudHost() {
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

/** Keeps the providers, so the models a connected workspace offers are known before the steps. */
function useCloudModelPlan(shell: EnvironmentThreadShell, models: CloudModels) {
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const machines = useAtomValue(cloudMachinesAtom);
  const here = providers.get(shell.environmentId) ?? [];
  const cloud = [...machines].find(([, machine]) => machine.cloud && machine.guessed !== true)?.[0];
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
  const company = () => start({ models: "company", picked: null, agent: null });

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
            {phase.kind === "signIn" ? (
              gt`Sign in to your ${{ account: phase.account }} account in your workspace. The chat then goes on there with it.`
            ) : phase.kind === "failed" ? (
              <T>The chat didn’t move. You can go on with it here.</T>
            ) : (
              <T>
                This chat continues in Cloud with its messages and files. It can’t move back to this
                computer yet.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        {phase.kind === "confirm" ? (
          <Confirmation shell={shell} choice={choice} onStart={start} />
        ) : phase.kind === "model" ? (
          <ModelQuestion shell={shell} plan={phase.plan} />
        ) : phase.kind === "signIn" ? (
          <>
            <DialogPanel>
              <WorkspaceSignIn environmentId={phase.environmentId} instanceId={phase.instanceId} />
            </DialogPanel>
            <DialogFooter>
              <Cancel />
              <Button size="sm" variant="outline" onClick={company}>
                <T>Use company models</T>
              </Button>
            </DialogFooter>
          </>
        ) : phase.kind === "failed" ? (
          <>
            <DialogPanel>
              <p role="alert" className="text-destructive text-sm">
                {phase.error}
              </p>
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
              <Button size="sm" onClick={() => start(choice)}>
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
                <Cancel />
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
  const project = useProject(scopeProjectRef(shell.environmentId, shell.projectId));
  const gateway = useLibraosCredits(shell.environmentId).data?.gateway;
  const own = usesOwnAccount(shell.modelSelection, here);
  const account = ownAccountName(
    here.find((provider) => provider.instanceId === shell.modelSelection.instanceId)?.driver,
  );
  const libraos = isLibraosGatewayInstanceId(shell.modelSelection.instanceId);
  // A model still to choose may be one that draws the same in both places.
  const goesOnWith = plan?.kind === "missing" ? picked : shell.modelSelection;
  const noRemote =
    project !== null &&
    remoteUrlOf(project) === "" &&
    !isScratchProject(
      project,
      readEnvironment(shell.environmentId)?.serverConfig?.scratchWorkspaceRoot,
    );
  const running = shell.runtime?.activeRunId != null;

  return (
    <>
      <DialogPanel>
        <div className="space-y-3 text-sm">
          {noRemote ? (
            <p role="alert">
              <T>
                Cloud gets a project’s code through Git, and this project has no Git remote. Publish
                it, for example to GitHub, then try again.
              </T>
            </p>
          ) : null}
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
          disabled={noRemote || (plan?.kind === "missing" && picked === null)}
          onClick={() =>
            onStart({ models, picked, agent: plan?.kind === "same" ? plan.agent : null })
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
  const modelName =
    readEnvironmentProviders(shell.environmentId)
      ?.find((provider) => provider.instanceId === instanceId)
      ?.models.find(({ slug }) => slug === model)?.name ?? model;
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

/** The workspace's own sign-in, as its provider settings show it; nothing of this computer's goes. */
function WorkspaceSignIn({
  environmentId,
  instanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}) {
  const gt = useGT();
  const provider = useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) =>
    providers.find((candidate) => candidate.instanceId === instanceId),
  );
  if (provider === undefined) return null;
  const shared = {
    environmentId,
    environmentLabel: gt`Cloud`,
    instanceId,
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
