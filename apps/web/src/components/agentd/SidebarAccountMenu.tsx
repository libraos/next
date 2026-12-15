import { libraosMemberCredits, libraosOwnerCredits } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  ChevronsUpDownIcon,
  KeyRoundIcon,
  LogInIcon,
  LogOutIcon,
  MonitorIcon,
  ReceiptTextIcon,
  SettingsIcon,
  UserIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import {
  useLibraosCredits,
  useLibraosGateway,
  useLibraosPlans,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import {
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  libraosWorkspace,
} from "./libraosAccount.logic";
import { SidebarAgentAccounts } from "./SidebarAgentAccounts";
import { sidebarAccount } from "./sidebarAccount.logic";
import { useLibraosSignOut } from "./useLibraosSignOut";

/**
 * The sidebar footer's account button: the LibraOS account's initials and a short name. Its menu
 * names the account, then its owner's Plans, Settings and the app's other pages, then Sign out
 * while a key is connected, or Sign in while none is, with each agent's own account between.
 */
export function SidebarAccountMenu() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const gateway = useLibraosGateway();
  const credits = useLibraosCredits();
  const plans = useLibraosPlans();
  const signIn = useLibraosSignIn();
  const { canSignOut, signOut } = useLibraosSignOut();
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();

  const gatewayAccount = gateway.data?.account ?? null;
  const account = sidebarAccount(
    gateway.environmentId === null ? null : libraosConnection(gateway),
    gatewayAccount,
  );
  const connected =
    account.kind === "account" || account.kind === "apiKey" || account.kind === "unnamed";
  const signedIn = connected ? libraosSignedInAs(gatewayAccount, credits.data) : null;
  // Only the balance tells an owner from a member: neither is assumed while it is not in.
  const ownsAccount = connected && libraosOwnerCredits(credits.data) !== null;
  const member = connected ? libraosMemberCredits(credits.data) : null;
  const role =
    signedIn?.kind === "member"
      ? gt({ context: "role in a LibraOS team" })`Member`
      : signedIn?.kind === "owner" && ownsAccount
        ? gt({ context: "role in a LibraOS team" })`Owner`
        : null;
  const plan = libraosPlan(credits.data, plans);
  const planName =
    member !== null ? (member.plan?.name ?? null) : plan.kind === "named" ? plan.name : null;
  const planLine = !connected
    ? null
    : planName !== null
      ? gt`Plan: ${{ plan: planName }}`
      : member === null && plan.kind === "none"
        ? gt`No plan`
        : null;
  const workspace = account.kind === "account" ? libraosWorkspace(gatewayAccount) : null;
  const details = [workspace, role].filter((part) => part !== null).join(" · ");
  const rejected = connected && account.rejected;

  let avatar: ReactNode;
  let label: string;
  let heading: string;
  let who: string;
  switch (account.kind) {
    case "account":
      avatar = account.initials;
      label = account.label;
      heading = account.email;
      who = gt`Signed in to LibraOS as ${{ email: account.email }}`;
      break;
    case "apiKey":
      avatar = <KeyRoundIcon className="size-3" />;
      label = gt`LibraOS API key`;
      heading = gt`Connected with an API key`;
      who = heading;
      break;
    case "unnamed":
      avatar = <KeyRoundIcon className="size-3" />;
      label = "LibraOS";
      heading = gt`Signed in to LibraOS`;
      who = heading;
      break;
    case "signedOut":
      avatar = <UserIcon className="size-3" />;
      label = gt({ context: "account button label when signed out of LibraOS" })`Not signed in`;
      heading = gt`Not signed in to LibraOS`;
      who = heading;
      break;
    case "checking":
      avatar = <UserIcon className="size-3" />;
      label = gt({
        context: "sidebar account button before the LibraOS account is known",
      })`Account`;
      heading = gt`Checking the LibraOS account…`;
      who = heading;
      break;
    case "unavailable":
      avatar = <UserIcon className="size-3" />;
      label = gt({
        context: "sidebar account button before the LibraOS account is known",
      })`Account`;
      heading = gt`The LibraOS account can't be read here`;
      who = heading;
      break;
  }

  const go = (to: () => void) => () => {
    if (isMobile) setOpenMobile(false);
    to();
  };
  const openAccountCard = () => void navigate({ to: "/settings/account", hash: "libraos-credits" });

  return (
    <SidebarMenuItem className="min-w-0 shrink">
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <SidebarMenuButton
                  aria-label={
                    account.kind === "account"
                      ? gt`LibraOS account: ${{ account: account.email }}`
                      : who
                  }
                  className="max-w-48 group-data-[collapsible=icon]:justify-center"
                  size="sm"
                  data-testid="sidebar-account-button"
                />
              }
            />
          }
          label={who}
        >
          <span
            aria-hidden="true"
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 font-semibold text-3xs text-primary",
              rejected && "bg-warning/20 text-warning-foreground",
            )}
          >
            {avatar}
          </span>
          <span
            className={cn(
              "min-w-0 truncate group-data-[collapsible=icon]:hidden",
              rejected && "text-warning-foreground",
            )}
          >
            {label}
          </span>
          <ChevronsUpDownIcon
            aria-hidden="true"
            className="size-3 shrink-0 opacity-60 group-data-[collapsible=icon]:hidden"
          />
        </SharedTooltipTrigger>
        <MenuPopup side="top" align="start" className="w-64">
          <div className="space-y-0.5 px-2 pt-1 pb-1.5 text-xs">
            <p className="text-muted-foreground">
              <T>LibraOS account</T>
            </p>
            <p
              className="wrap-anywhere font-medium text-foreground text-sm"
              data-testid="sidebar-account-heading"
            >
              {heading}
            </p>
            {details === "" ? null : (
              <p className="wrap-anywhere text-muted-foreground">{details}</p>
            )}
            {planLine === null ? null : <p className="text-muted-foreground">{planLine}</p>}
            {rejected ? (
              <p className="text-warning-foreground">{gt`Gateway key rejected`}</p>
            ) : null}
          </div>
          <MenuSeparator />
          {ownsAccount ? (
            <MenuItem
              onClick={go(() => void navigate({ to: "/settings/account", hash: "libraos-plans" }))}
            >
              <ReceiptTextIcon />
              <T>Plans</T>
            </MenuItem>
          ) : null}
          <MenuItem
            onClick={go(() => void navigate({ to: connected ? "/settings/account" : "/settings" }))}
          >
            <SettingsIcon />
            <T>Settings</T>
          </MenuItem>
          <MenuSeparator />
          {pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
            <MenuItem
              onClick={go(
                () =>
                  void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
              )}
            >
              <PullRequestGlyph.pullRequest />
              {gt`Pull requests`}
            </MenuItem>
          ) : null}
          {issuesSupported && !hiddenEntries.includes("issues") ? (
            <MenuItem
              onClick={go(
                () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
              )}
            >
              <IssueGlyph.issue />
              {gt({ context: "sidebar link to the list of issues" })`Issues`}
            </MenuItem>
          ) : null}
          {!hiddenEntries.includes("usage") ? (
            <MenuItem onClick={go(() => void navigate({ to: "/usage" }))}>
              <ChartNoAxesColumnIcon />
              {gt`Usage`}
            </MenuItem>
          ) : null}
          <MenuItem onClick={go(() => void navigate({ to: "/machines" }))}>
            <MonitorIcon />
            {gt`Machines`}
          </MenuItem>
          <SidebarAgentAccounts environmentId={gateway.environmentId} />
          {canSignOut ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={go(() => void signOut())}>
                <LogOutIcon />
                <T>Sign out</T>
              </MenuItem>
            </>
          ) : null}
          {account.kind === "signedOut" ? (
            <>
              <MenuSeparator />
              <MenuItem
                onClick={go(() => {
                  // Started in the click: the web build may only open the sign-in tab here.
                  void signIn.start();
                  openAccountCard();
                })}
              >
                <LogInIcon />
                {gt`Sign in to LibraOS`}
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
