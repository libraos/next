import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { BotIcon } from "lucide-react";

import { serverEnvironment } from "../../state/server";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator } from "../ui/menu";
import { useSidebarMobile } from "../ui/sidebar";
import { agentAccounts } from "./agentAccounts.logic";

const NO_ENVIRONMENT = Atom.make(null);

/**
 * The account menu's Agent accounts: each coding agent's sign-in status, read-only, then the way to
 * Settings' provider accounts, where signing in, out or switching happens (read-only there too
 * without the right to manage providers). No account names here, for screen sharing.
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
  const agents = agentAccounts(providers, settings, resolveProviderInstanceDisplayName);
  // Phones manage agent accounts in Settings, as the mobile apps do (next#564).
  if (isMobile || environmentId === null || agents.length === 0) return null;

  return (
    <>
      <MenuSeparator />
      <MenuGroup>
        <MenuGroupLabel>
          <T>Agent accounts</T>
        </MenuGroupLabel>
        {agents.map((agent) => {
          const status =
            agent.state === "signedIn"
              ? gt`Signed in`
              : agent.state === "signedOut"
                ? gt`Signed out`
                : agent.state === "configured"
                  ? gt`Uses a configured key or endpoint`
                  : gt`Sign-in status unknown`;
          return (
            <MenuItem key={agent.instanceId} aria-label={`${agent.name}: ${status}`} disabled>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{agent.name}</span>
                <span className="block wrap-anywhere text-muted-foreground text-xs">{status}</span>
              </span>
            </MenuItem>
          );
        })}
        <MenuItem
          onClick={() => void navigate({ to: "/settings/providers", search: { environmentId } })}
        >
          <BotIcon />
          <T>Manage agent accounts in Settings</T>
        </MenuItem>
      </MenuGroup>
    </>
  );
}
