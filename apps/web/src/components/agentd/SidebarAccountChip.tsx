import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthProvidersManageScope,
  libraosMemberCredits,
  libraosOwnerCredits,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { KeyRoundIcon, LogInIcon } from "lucide-react";

import {
  openLibraosSignInPage,
  useLibraosCredits,
  useLibraosGateway,
  useLibraosPlans,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { useSidebarMobile } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  libraosWorkspace,
} from "./libraosAccount.logic";
import { agentAccounts } from "./agentAccounts.logic";
import { libraosConsoleUrl } from "./libraosConsole";
import { useLibraosSignOut } from "./useLibraosSignOut";

const rowClass =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-sidebar-foreground outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset data-[popup-open]:bg-sidebar-row-hover group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0";
const avatarClass =
  "flex size-6 shrink-0 items-center justify-center rounded-full bg-sidebar-control-surface font-medium text-2xs text-sidebar-foreground uppercase";
const textClass = "min-w-0 flex-1 group-data-[collapsible=icon]:hidden";

/**
 * The sidebar footer's LibraOS account: who Next is signed in as and on which plan, from the reads
 * the Settings card already makes. Its menu leads to that card, Console's billing (owners only) and
 * Settings, and signs out. It also lists the coding agents' own accounts, whatever the Gateway
 * says: each signs out here, or opens its provider's Account row to sign in or change account.
 */
export function SidebarAccountChip() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const gateway = useLibraosGateway();
  const credits = useLibraosCredits();
  const plans = useLibraosPlans();
  const { canSignOut, signOut } = useLibraosSignOut();
  const agents = useAgentAccounts(gateway.environmentId);
  const canManageAgents = useEnvironmentScope(gateway.environmentId, AuthProvidersManageScope);
  const environmentLabel = useEnvironment(gateway.environmentId)?.label ?? gt`this computer`;
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth);
  if (gateway.environmentId === null) return null;
  const environmentId = gateway.environmentId;
  const connection = libraosConnection(gateway);
  const go = (to: "/settings" | "/settings/account", hash?: string) => {
    if (isMobile) setOpenMobile(false);
    void navigate(hash === undefined ? { to } : { to, hash });
  };
  const openAgent = (instanceId: ProviderInstanceId) => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/settings/providers", search: { environmentId, instanceId } });
  };
  const signOutAgent = async (instanceId: ProviderInstanceId, name: string) => {
    if (isMobile) setOpenMobile(false);
    // The provider's Account row asks the same before it signs out.
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Sign out of ${{ provider: name }} on ${{ environment: environmentLabel }}? This stops running threads that share this sign-in. Thread history is kept.`,
    );
    if (!confirmed) return;
    const result = await logout({ environmentId, input: { instanceId } });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: gt`Signed out of ${{ agent: name }}` });
    }
  };
  const agentItems = agents.map((agent) => {
    const label =
      agent.state === "signedIn"
        ? agent.email === null
          ? gt`${{ agent: agent.name }}: signed in`
          : gt`${{ agent: agent.name }}: signed in as ${{ email: agent.email }}`
        : agent.state === "signInRequired"
          ? gt`${{ agent: agent.name }}: sign-in required`
          : agent.name;
    const text = (
      <span className="min-w-0 flex-1">
        <span className="block truncate">{agent.name}</span>
        {agent.email === null ? null : (
          <span className="block truncate text-muted-foreground text-xs">{agent.email}</span>
        )}
      </span>
    );
    if (agent.state !== "signedIn") {
      return (
        <MenuItem
          key={agent.instanceId}
          aria-label={label}
          onClick={() => openAgent(agent.instanceId)}
        >
          {text}
          {agent.state === "signInRequired" ? (
            <span className="ms-auto shrink-0 ps-4 text-warning-foreground text-xs">
              {gt`Sign in`}
            </span>
          ) : null}
        </MenuItem>
      );
    }
    return (
      <MenuSub key={agent.instanceId}>
        <MenuSubTrigger aria-label={label}>{text}</MenuSubTrigger>
        <MenuSubPopup className="w-48">
          <MenuItem onClick={() => openAgent(agent.instanceId)}>
            <T>Change account</T>
          </MenuItem>
          {agent.canSignOut && canManageAgents ? (
            <MenuItem onClick={() => void signOutAgent(agent.instanceId, agent.name)}>
              <T>Sign out</T>
            </MenuItem>
          ) : null}
        </MenuSubPopup>
      </MenuSub>
    );
  });
  const agentGroup = (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Agent accounts</T>
      </MenuGroupLabel>
      {agentItems}
    </MenuGroup>
  );
  const agentSection =
    agents.length === 0 ? null : (
      <>
        <MenuSeparator />
        {agentGroup}
      </>
    );

  if (connection.kind === "checking" || connection.kind === "failed") {
    if (agents.length === 0) return null;
    // The agents' own accounts do not depend on the Gateway, so they stay reachable.
    return (
      <Menu>
        <MenuTrigger
          render={<button type="button" aria-label={gt`Accounts`} className={rowClass} />}
        >
          <span aria-hidden className={avatarClass}>
            <KeyRoundIcon className="size-3.5" />
          </span>
          <span className={cn(textClass, "truncate")}>
            <T>Accounts</T>
          </span>
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="w-64">
          {agentGroup}
        </MenuPopup>
      </Menu>
    );
  }
  if (connection.kind === "signedOut") {
    const label = gt`Sign in to LibraOS`;
    if (agentSection !== null) {
      return (
        <Menu>
          <MenuTrigger
            render={<button type="button" aria-label={gt`Accounts`} className={rowClass} />}
          >
            <span aria-hidden className={avatarClass}>
              <LogInIcon className="size-3.5" />
            </span>
            <span className={cn(textClass, "truncate")}>{label}</span>
          </MenuTrigger>
          <MenuPopup side="top" align="start" className="w-64">
            <MenuItem onClick={() => go("/settings/account", "libraos-credits")}>{label}</MenuItem>
            {agentSection}
          </MenuPopup>
        </Menu>
      );
    }
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={label}
              className={rowClass}
              onClick={() => go("/settings/account", "libraos-credits")}
            />
          }
        >
          <span aria-hidden className={avatarClass}>
            <LogInIcon className="size-3.5" />
          </span>
          <span className={cn(textClass, "truncate")}>{label}</span>
        </TooltipTrigger>
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
    );
  }

  const account = gateway.data?.account ?? null;
  const signedIn = libraosSignedInAs(account, credits.data);
  const member = libraosMemberCredits(credits.data);
  // Only the balance tells an owner from a member: neither is assumed while it is not in.
  const ownsAccount = libraosOwnerCredits(credits.data) !== null;
  const email = signedIn?.kind === "owner" || signedIn?.kind === "member" ? signedIn.email : null;
  const workspace = libraosWorkspace(account);
  const role =
    signedIn?.kind === "member"
      ? gt({ context: "role in a LibraOS team" })`Member`
      : signedIn?.kind === "owner" && ownsAccount
        ? gt({ context: "role in a LibraOS team" })`Owner`
        : null;
  const plan = libraosPlan(credits.data, plans);
  const planName =
    member !== null
      ? (member.plan?.name ?? null)
      : plan.kind === "named"
        ? plan.name
        : plan.kind === "none"
          ? gt`No plan`
          : null;
  const subtitle = connection.kind === "rejected" ? gt`Gateway key rejected` : planName;
  const title = email ?? (signedIn?.kind === "apiKey" ? gt`LibraOS API key` : "LibraOS");
  const initial = email === null ? null : Array.from(email)[0];

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={gt`LibraOS account: ${{ account: title }}`}
            className={rowClass}
          />
        }
      >
        <Tooltip>
          <TooltipTrigger render={<span aria-hidden className={avatarClass} />}>
            {initial ?? <KeyRoundIcon className="size-3.5" />}
          </TooltipTrigger>
          <TooltipPopup side="top">{title}</TooltipPopup>
        </Tooltip>
        <span className={textClass}>
          <span className="block truncate font-medium">{title}</span>
          {subtitle === null ? null : (
            <span
              className={cn(
                "block truncate",
                connection.kind === "rejected"
                  ? "text-warning-foreground"
                  : "text-sidebar-muted-foreground",
              )}
            >
              {subtitle}
            </span>
          )}
        </span>
      </MenuTrigger>
      <MenuPopup side="top" align="start" className="w-64">
        <div className="space-y-0.5 px-2 py-1.5 text-xs">
          <p className="wrap-anywhere font-medium text-foreground text-sm">
            {email ?? (signedIn?.kind === "apiKey" ? gt`Connected with an API key` : "LibraOS")}
          </p>
          {workspace === null && role === null ? null : (
            <p className="wrap-anywhere text-muted-foreground">
              {[workspace, role].filter((part) => part !== null).join(" · ")}
            </p>
          )}
        </div>
        <MenuSeparator />
        <MenuItem onClick={() => go("/settings/account", "libraos-credits")}>
          <T>Account & credits</T>
        </MenuItem>
        {ownsAccount ? (
          <MenuItem
            onClick={() =>
              openLibraosSignInPage(plans.data?.manageUrl ?? libraosConsoleUrl("/plans"))
            }
          >
            <T>Plans & billing</T>
          </MenuItem>
        ) : null}
        <MenuItem onClick={() => go("/settings")}>
          <T>Settings</T>
        </MenuItem>
        {agentSection}
        {canSignOut ? (
          <>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void signOut();
              }}
            >
              <T>Sign out</T>
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

const NO_ENVIRONMENT = Atom.make(null);

function useAgentAccounts(environmentId: EnvironmentId | null) {
  const providers = useAtomValue(
    environmentId === null ? NO_ENVIRONMENT : serverEnvironment.providersValueAtom(environmentId),
  );
  const settings = useAtomValue(
    environmentId === null ? NO_ENVIRONMENT : serverEnvironment.configValueAtom(environmentId),
  )?.settings;
  return agentAccounts(providers, settings, resolveProviderInstanceDisplayName);
}
