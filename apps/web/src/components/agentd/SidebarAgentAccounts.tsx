import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import { useSidebarMobile } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { redactedPlaceholder } from "../settings/RedactedSensitiveText";
import { agentAccounts } from "./agentAccounts.logic";

const NO_ENVIRONMENT = Atom.make(null);

/**
 * The account menu's Agent accounts: each coding agent's own sign-in, whatever the LibraOS Gateway
 * says. A signed-in agent signs out here or opens its provider's Account row to change account; one
 * that needs sign-in opens that row. One on a configured key or endpoint only shows it and opens its
 * settings. Without the right to manage providers the rows only show status.
 */
export function SidebarAgentAccounts({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile } = useSidebarMobile();
  const providers = useAtomValue(
    environmentId === null ? NO_ENVIRONMENT : serverEnvironment.providersValueAtom(environmentId),
  );
  const settings = useAtomValue(
    environmentId === null ? NO_ENVIRONMENT : serverEnvironment.configValueAtom(environmentId),
  )?.settings;
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const environmentLabel = useEnvironment(environmentId)?.label ?? gt`this computer`;
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth);
  // Masked by default for screen sharing; shown only on request, for this open menu.
  const [emailsShown, setEmailsShown] = useState(false);
  const emailIdPrefix = useId();
  const agents = agentAccounts(
    providers,
    settings,
    resolveProviderInstanceDisplayName,
    useMessages(),
  );
  // Phones manage agent accounts in Settings, as the mobile apps do (next#564).
  if (isMobile || environmentId === null || agents.length === 0) return null;

  const openAgent = (instanceId: ProviderInstanceId) => {
    void navigate({ to: "/settings/providers", search: { environmentId, instanceId } });
  };
  const signOut = async (instanceId: ProviderInstanceId, name: string) => {
    const failed = (error: unknown) =>
      toastManager.add({
        type: "error",
        title: gt`Could not sign out of ${{ agent: name }}`,
        description: error instanceof Error ? error.message : undefined,
      });
    let confirmed: boolean;
    try {
      // The provider's Account row asks the same before it signs out.
      confirmed = await ensureLocalApi().dialogs.confirm(
        gt`Sign out of ${{ provider: name }} on ${{ environment: environmentLabel }}? This stops running threads that share this sign-in. Thread history is kept.`,
      );
    } catch (error) {
      failed(error);
      return;
    }
    if (!confirmed) return;
    const result = await logout({ environmentId, input: { instanceId } });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: gt`Signed out of ${{ agent: name }}` });
    } else if (!isAtomCommandInterrupted(result)) {
      failed(squashAtomCommandFailure(result));
    }
  };

  return (
    <>
      <MenuSeparator />
      <MenuGroup>
        <MenuGroupLabel>
          <T>Agent accounts</T>
        </MenuGroupLabel>
        {agents.map((agent, index) => {
          // Masked as in Settings unless shown below, and never in the name, for screen sharing (next#635).
          // A shown address describes the row, so assistive technology reads it too.
          const emailId =
            emailsShown && agent.email !== null ? `${emailIdPrefix}-${index}` : undefined;
          const label =
            agent.state === "signedIn"
              ? gt`${{ agent: agent.name }}: signed in`
              : agent.state === "signInRequired"
                ? gt`${{ agent: agent.name }}: sign-in required`
                : gt`${{ agent: agent.name }}: sign-in status unknown`;
          const detail =
            agent.email !== null ? (
              emailId ? (
                <span id={emailId}>{agent.email}</span>
              ) : (
                <span className="select-none blur-xs" aria-hidden>
                  {redactedPlaceholder(agent.email)}
                </span>
              )
            ) : agent.configured && agent.credential !== null ? (
              agent.credential
            ) : agent.state === "signedIn" ? (
              gt`Signed in`
            ) : agent.state === "unknown" ? (
              gt`Sign-in status unknown`
            ) : null;
          const text = (
            <span className="min-w-0 flex-1">
              <span className="block truncate">{agent.name}</span>
              {detail === null ? null : (
                <span className="block wrap-anywhere text-muted-foreground text-xs">{detail}</span>
              )}
            </span>
          );
          if (!canManage) {
            return (
              <MenuItem
                key={agent.instanceId}
                aria-label={label}
                aria-describedby={emailId}
                disabled
              >
                {text}
                {agent.state === "signInRequired" && !agent.configured ? (
                  <span className="ms-auto shrink-0 ps-4 text-muted-foreground text-xs">
                    {gt`Needs sign-in`}
                  </span>
                ) : null}
              </MenuItem>
            );
          }
          // A key or endpoint set up for the agent outranks its sign-in: only its settings change it.
          if (agent.state !== "signedIn" || agent.configured) {
            return (
              <MenuItem
                key={agent.instanceId}
                aria-label={label}
                aria-describedby={emailId}
                onClick={() => openAgent(agent.instanceId)}
              >
                {text}
                {agent.state === "signInRequired" && !agent.configured ? (
                  <span className="ms-auto shrink-0 ps-4 text-warning-foreground text-xs">
                    {gt`Sign in`}
                  </span>
                ) : null}
              </MenuItem>
            );
          }
          return (
            <MenuSub key={agent.instanceId}>
              <MenuSubTrigger aria-label={label} aria-describedby={emailId}>
                {text}
              </MenuSubTrigger>
              <MenuSubPopup className="w-48">
                <MenuItem onClick={() => openAgent(agent.instanceId)}>
                  <T>Change account</T>
                </MenuItem>
                {agent.canSignOut ? (
                  <MenuItem onClick={() => void signOut(agent.instanceId, agent.name)}>
                    <T>Sign out</T>
                  </MenuItem>
                ) : null}
              </MenuSubPopup>
            </MenuSub>
          );
        })}
        {agents.some((agent) => agent.email !== null) ? (
          <MenuItem closeOnClick={false} onClick={() => setEmailsShown((shown) => !shown)}>
            <span className="text-muted-foreground text-xs">
              {emailsShown ? gt`Hide emails` : gt`Show emails`}
            </span>
          </MenuItem>
        ) : null}
      </MenuGroup>
    </>
  );
}
