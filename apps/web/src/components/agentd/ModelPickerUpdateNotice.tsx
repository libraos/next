import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@t3tools/client-runtime/providerUpdateRequiredModels";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ServerProvider } from "@t3tools/contracts/server";
import { compareSemverVersions } from "@t3tools/shared/semver";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

type UpdateRequiredSource = Pick<
  ServerProvider,
  "instanceId" | "driver" | "updateRequiredModels" | "versionAdvisory" | "updateState"
>;

function agentProductName(driver: ServerProvider["driver"]): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
  if (driver === "codex") return "Codex CLI";
  if (driver === "claudeAgent") return "Claude Code";
  return PROVIDER_DISPLAY_NAMES[driver] ?? driver;
}

/**
 * Heads an agent's model list when some of its models need a newer CLI: which version, a way to
 * get it, and those models greyed out under it.
 */
export function ModelPickerUpdateNotice(props: {
  environmentId: EnvironmentId | null;
  source: UpdateRequiredSource;
  onRequestClose: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, { reportFailure: false });
  const [starting, setStarting] = useState(false);
  const canManageProviders = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  const models = props.source.updateRequiredModels ?? [];
  if (models.length === 0) return null;
  const minVersion = models
    .map((model) => model.minVersion)
    .reduce((highest, version) =>
      compareSemverVersions(version, highest) > 0 ? version : highest,
    );
  const version = minVersion.replace(/^v/, "");
  const explanation =
    formatProviderUpdateRequiredNotice(props.source, "", messages, locale) ?? undefined;
  const updating =
    starting ||
    props.source.updateState?.status === "running" ||
    props.source.updateState?.status === "queued";
  const channelLags = providerUpdateChannelLags(props.source);
  const canUpdateHere =
    !channelLags && props.source.versionAdvisory?.canUpdate === true && canManageProviders;
  const runUpdate = async () => {
    if (props.environmentId === null) return;
    setStarting(true);
    const result = await updateProvider({
      environmentId: props.environmentId,
      input: { provider: props.source.driver, instanceId: props.source.instanceId },
    });
    setStarting(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not update ${{ provider: agentProductName(props.source.driver) }}`,
        description: error instanceof Error ? error.message : gt`The update could not be started.`,
      });
    }
  };
  return (
    <div
      className="shrink-0 px-2 pt-1.5"
      data-model-picker-update-required={props.source.instanceId}
    >
      <div className="flex min-h-8 items-center gap-2 ps-2">
        <SharedTooltipTrigger
          render={
            <p className="min-w-0 flex-1 truncate font-medium text-muted-foreground text-xs" />
          }
          label={explanation}
          className="max-w-72"
        >
          {gt`Requires ${{ product: agentProductName(props.source.driver) }} ${{ version }}+`}
        </SharedTooltipTrigger>
        {canUpdateHere ? (
          <Button size="xs" variant="outline" disabled={updating} onClick={() => void runUpdate()}>
            {updating ? <Spinner className="size-3" /> : null}
            {updating ? gt`Updating…` : gt({ context: "button, updates an agent's CLI" })`Update`}
          </Button>
        ) : channelLags ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              props.onRequestClose?.();
              void navigate({ to: "/settings/providers" });
            }}
          >
            {gt({ context: "button, opens provider settings" })`Settings`}
          </Button>
        )}
      </div>
      {models.map((model) => (
        <SharedTooltipTrigger
          key={model.slug}
          render={
            <div
              aria-disabled="true"
              data-model-update-required={model.slug}
              className="flex min-h-9 items-center rounded-sm px-2 text-muted-foreground/70 text-sm"
            />
          }
          label={explanation}
          className="max-w-72"
        >
          {model.name}
        </SharedTooltipTrigger>
      ))}
    </div>
  );
}
