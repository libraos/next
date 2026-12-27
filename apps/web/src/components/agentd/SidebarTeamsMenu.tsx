import type { LibraosTeamAccount } from "@t3tools/contracts/libraosTeams";
import { useGT } from "gt-react";
import { CheckIcon, LayoutListIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { useState } from "react";

import { useLibraosTeamsSummary, useSwitchLibraosTeam } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuSearchInput,
  MenuSeparator,
} from "../ui/menu";
import {
  canOpenTeam,
  filterTeamAccounts,
  groupTeamAccounts,
  hasTeams,
  managesTeam,
  showsAllTeams,
  TEAM_SEARCH_FROM,
} from "./libraosTeams.logic";
import { useLibraosTeamWords } from "./useLibraosTeamWords";

/**
 * The account menu's Teams: the person's accounts grouped as Console groups them, a click switching
 * to one, with a search box from six on; then All teams (not for a Member's only team), Invite
 * people and New team (for whom Console lets open one).
 */
export function SidebarTeamsMenu({
  accounts,
  onNavigate,
}: {
  readonly accounts: ReadonlyArray<LibraosTeamAccount>;
  readonly onNavigate: (to: "all" | "invite" | "new") => void;
}) {
  const gt = useGT();
  const words = useLibraosTeamWords();
  const { canSwitch, switching, switchTo } = useSwitchLibraosTeam();
  // Read while the menu is open: Console says there whether the person may open a team.
  const summary = useLibraosTeamsSummary();
  const [query, setQuery] = useState("");
  const teams = hasTeams(accounts);
  const current = accounts.find((account) => account.current) ?? null;
  const shown = filterTeamAccounts(accounts, query);
  return (
    <>
      {teams ? (
        <>
          <MenuSeparator />
          {accounts.length >= TEAM_SEARCH_FROM ? (
            <MenuSearchInput
              aria-label={gt`Search teams`}
              placeholder={gt`Search teams`}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          ) : null}
          <div className="max-h-72 overflow-y-auto" data-testid="sidebar-team-list">
            {groupTeamAccounts(shown).map(({ group, accounts: inGroup }) => (
              <MenuGroup key={group}>
                <MenuGroupLabel>{words.group(group)}</MenuGroupLabel>
                {inGroup.map((account) => (
                  <MenuItem
                    key={account.accountId}
                    aria-current={account.current ? "true" : undefined}
                    disabled={!account.current && (!canSwitch || switching !== null)}
                    closeOnClick={!account.current}
                    onClick={() => {
                      if (!account.current) void switchTo(account);
                    }}
                  >
                    <CheckIcon
                      aria-hidden="true"
                      className={cn("shrink-0", account.current ? "opacity-100" : "opacity-0")}
                    />
                    <span className="min-w-0 truncate">{account.name}</span>
                    <MenuItemDetail>{words.role(account)}</MenuItemDetail>
                  </MenuItem>
                ))}
              </MenuGroup>
            ))}
            {shown.length === 0 ? (
              <p className="px-2 py-1.5 text-muted-foreground text-xs">{gt`No team has that name`}</p>
            ) : null}
          </div>
          {showsAllTeams(accounts) ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => onNavigate("all")}>
                <LayoutListIcon />
                {gt`All teams`}
              </MenuItem>
            </>
          ) : null}
        </>
      ) : null}
      {teams && managesTeam(current) && current?.group !== "member" ? (
        <MenuItem onClick={() => onNavigate("invite")}>
          <UserPlusIcon />
          {gt`Invite people`}
        </MenuItem>
      ) : null}
      {canOpenTeam(current, summary.data) ? (
        <>
          {teams ? null : <MenuSeparator />}
          <MenuItem onClick={() => onNavigate("new")}>
            <PlusIcon />
            {gt`New team`}
          </MenuItem>
        </>
      ) : null}
    </>
  );
}
