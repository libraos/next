import { libraosMemberCredits, libraosOwnerCredits } from "@t3tools/contracts";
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
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useSidebarMobile } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  libraosWorkspace,
} from "./libraosAccount.logic";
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
 * Settings, and signs out.
 */
export function SidebarAccountChip() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const gateway = useLibraosGateway();
  const credits = useLibraosCredits();
  const plans = useLibraosPlans();
  const { canSignOut, signOut } = useLibraosSignOut();
  if (gateway.environmentId === null) return null;
  const connection = libraosConnection(gateway);
  const go = (to: "/settings" | "/settings/account", hash?: string) => {
    if (isMobile) setOpenMobile(false);
    void navigate(hash === undefined ? { to } : { to, hash });
  };

  if (connection.kind === "checking" || connection.kind === "failed") return null;
  if (connection.kind === "signedOut") {
    const label = gt`Sign in to LibraOS`;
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
