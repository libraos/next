import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isLibraosGatewayInstanceId,
  isLibraosModelsOffRefusal,
} from "@t3tools/contracts/libraosGateway";
import { T, useGT } from "gt-react";
import { CircleAlertIcon, CloudIcon } from "lucide-react";
import { useContext, useEffect } from "react";

import type { DraftId } from "../../composerDraftStore";
import { libraosGatewayQueries } from "../../lib/libraosGatewayState";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { chooseCloud } from "./cloudRun";
import { openCloudSwitch, useCanContinueInCloud } from "./cloudSwitch";
import { useCompanyCloud } from "./companyCloud";
import { useLocalModels } from "./localModels";

const READ_AGAIN_MS = 60_000;

/** The one sentence for it, on Run on, in the model picker and in a chat. */
export function useModelsOffText() {
  const gt = useGT();
  return gt`Your team’s owner turned off LibraOS models on this computer.`;
}

/**
 * A chat of this computer while the team's owner has turned off LibraOS models on it (cloud#1043):
 * none can be picked, and a chat on one says why it can't send and offers Cloud. A refusal does the
 * same until the plan was read again. Null for any chat that isn't concerned.
 */
export function useLocalModelsOff(input: {
  readonly environmentId: EnvironmentId;
  /** A new chat, which moves with Run on. */
  readonly draftId: DraftId | null;
  /** A started one, which continues in Cloud. */
  readonly threadRef: ScopedThreadRef | null;
  /** Its next message runs on `environmentId`. */
  readonly runsHere: boolean;
  /** The agents it goes to. */
  readonly instanceIds: ReadonlyArray<string | null | undefined>;
  /** The last run, when LibraOS refused it as `model_use_on_gateway`. */
  readonly refused: { readonly at: string | null; readonly error: string | null } | null;
  readonly onChooseModel: () => void;
}): {
  /** Why the picker doesn't offer this agent's models here. */
  readonly pickReason: (instanceId: string) => string | null;
  readonly notice: {
    readonly blockReason: string;
    readonly notice: ComposerBannerStackItem;
  } | null;
} | null {
  const { environmentId, draftId, threadRef, runsHere, instanceIds, refused } = input;
  const gt = useGT();
  const reason = useModelsOffText();
  const registry = useContext(RegistryContext);
  const here = usePrimaryEnvironmentId() === environmentId && runsHere;
  const { offOn, readAt, onCompanyGateway } = useLocalModels(here);
  const known = here && offOn === environmentId;
  // What LibraOS said since the refusal counts: its owner can have turned them on again.
  const refusedNow =
    here &&
    refused !== null &&
    isLibraosModelsOffRefusal(refused.error) &&
    (readAt === null || (refused.at !== null && readAt < Date.parse(refused.at)));
  const off = known || refusedNow;
  const concerned = off && instanceIds.some((id) => id != null && isLibraosGatewayInstanceId(id));
  const canContinue = useCanContinueInCloud(concerned ? threadRef : null);
  const company = useCompanyCloud(concerned && draftId !== null);
  const cloudAccount =
    draftId !== null && (company.state !== "none" || company.ownChoice === true)
      ? company.account
      : null;

  const follows = onCompanyGateway || concerned;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the owner can turn them off or on while this chat is open, and nothing else tells this app
  useEffect(() => {
    if (!follows) return;
    const timer = window.setInterval(
      () => registry.refresh(libraosGatewayQueries.credits(environmentId)),
      READ_AGAIN_MS,
    );
    return () => window.clearInterval(timer);
  }, [follows, environmentId, registry]);

  if (!off) return null;
  const toCloud =
    threadRef !== null && canContinue
      ? { label: <T>Continue in Cloud</T>, open: () => openCloudSwitch(threadRef) }
      : draftId !== null && cloudAccount !== null
        ? { label: <T>Run in Cloud</T>, open: () => chooseCloud(draftId, cloudAccount) }
        : null;
  return {
    pickReason: (instanceId) => (isLibraosGatewayInstanceId(instanceId) ? reason : null),
    notice: concerned
      ? {
          blockReason: reason,
          notice: {
            id: "local-models-off",
            variant: "warning",
            icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
            title: reason,
            actions: (
              <>
                <Button
                  size="xs"
                  variant={toCloud === null ? "outline" : "ghost"}
                  onClick={input.onChooseModel}
                >
                  {gt`Choose model`}
                </Button>
                {toCloud === null ? null : (
                  <Button size="xs" variant="outline" onClick={toCloud.open}>
                    <CloudIcon aria-hidden />
                    {toCloud.label}
                  </Button>
                )}
              </>
            ),
          },
        }
      : null,
  };
}
