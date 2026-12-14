import { libraosMemberCredits, libraosOwnerCredits } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { KeyRoundIcon, SettingsIcon } from "lucide-react";

import {
  openLibraosSignInPage,
  useLibraosCredits,
  useLibraosGateway,
  useLibraosPlans,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import {
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  libraosWorkspace,
} from "./libraosAccount.logic";
import { libraosConsoleUrl } from "./libraosConsole";

const avatarClass =
  "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-2xs text-foreground uppercase";

/**
 * The sidebar's Settings button. It opens one menu for the app's settings and the LibraOS account:
 * who Next is signed in as and on which plan, the account card, Console's billing (owners only)
 * and signing out, so the account has no second entry beside it.
 */
export function SidebarSettingsMenu() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const gateway = useLibraosGateway();
  const credits = useLibraosCredits();
  const plans = useLibraosPlans();
  const connection = libraosConnection(gateway);
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const go = (to: "/settings" | "/settings/providers", hash?: string) => {
    close();
    void navigate(hash === undefined ? { to } : { to, hash });
  };
  const label = gt`Settings`;

  // Nothing is known of the account yet: the button is Settings alone.
  if (
    gateway.environmentId === null ||
    connection.kind === "checking" ||
    connection.kind === "failed"
  ) {
    return (
      <SidebarMenuItem className="shrink-0">
        <SharedTooltipTrigger
          render={
            <SidebarMenuButton aria-label={label} onClick={() => go("/settings")} size="icon">
              <SettingsIcon />
            </SidebarMenuButton>
          }
          label={label}
        />
      </SidebarMenuItem>
    );
  }

  const trigger = (
    <MenuTrigger render={<SidebarMenuButton aria-label={label} size="icon" />}>
      <SettingsIcon />
    </MenuTrigger>
  );
  const settingsItem = (
    <MenuItem onClick={() => go("/settings")}>
      <T>Settings</T>
    </MenuItem>
  );

  if (connection.kind === "signedOut") {
    return (
      <SidebarMenuItem className="shrink-0">
        <Menu>
          {trigger}
          <MenuPopup side="top" align="start" className="w-64">
            {settingsItem}
            <MenuSeparator />
            {/* Where the account's name goes once signed in. */}
            <div className="px-2 py-1.5">
              <Button
                size="sm"
                className="w-full"
                onClick={() => go("/settings/providers", "libraos-credits")}
              >
                <T>Sign in to LibraOS</T>
              </Button>
            </div>
          </MenuPopup>
        </Menu>
      </SidebarMenuItem>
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
  const owner = signedIn?.kind === "member" ? signedIn.owner : null;
  const subtitle =
    connection.kind === "rejected"
      ? gt`Gateway key rejected`
      : member === null
        ? planName
        : owner === null
          ? planName === null
            ? gt`Paid by your team`
            : gt`${{ plan: planName }} · paid by your team`
          : planName === null
            ? gt`Paid by ${{ owner }}`
            : gt`${{ plan: planName }} · paid by ${{ owner }}`;
  const title = email ?? (signedIn?.kind === "apiKey" ? gt`LibraOS API key` : "LibraOS");
  const initial = email === null ? null : Array.from(email)[0];

  return (
    <SidebarMenuItem className="shrink-0">
      <Menu>
        {trigger}
        <MenuPopup side="top" align="start" className="w-64">
          {settingsItem}
          <MenuSeparator />
          <MenuItem onClick={() => go("/settings/providers", "libraos-credits")}>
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
          {/* Signing out is finished where the key is: a sign-in's key is revoked in the browser. */}
          <MenuItem
            onClick={() => {
              close();
              void navigate({
                to: "/settings/providers",
                search: (search) => ({ ...search, setupEndpoint: "gateway" as const }),
              });
            }}
          >
            <T>Sign out…</T>
          </MenuItem>
          <MenuSeparator />
          <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
            <span aria-hidden className={avatarClass}>
              {initial ?? <KeyRoundIcon className="size-3.5" />}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="wrap-anywhere font-medium text-foreground text-sm">{title}</p>
              {[workspace, role, subtitle].every((part) => part === null) ? null : (
                <p
                  className={cn(
                    "wrap-anywhere",
                    connection.kind === "rejected"
                      ? "text-warning-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {[workspace, role, subtitle].filter((part) => part !== null).join(" · ")}
                </p>
              )}
            </div>
          </div>
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
