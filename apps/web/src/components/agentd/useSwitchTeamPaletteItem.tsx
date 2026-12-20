import { useGT } from "gt-react";
import { ArrowLeftRightIcon, CheckIcon } from "lucide-react";

import { useLibraosTeamAccounts, useSwitchLibraosTeam } from "../../lib/libraosTeamsState";
import type { CommandPaletteActionItem, CommandPaletteSubmenuItem } from "../CommandPalette.logic";
import { groupTeamAccounts, hasTeams } from "./libraosTeams.logic";
import { useLibraosTeamWords } from "./useLibraosTeamWords";

const ICON_CLASS = "size-4 text-muted-foreground/80";

/** The command palette's Switch team: the account menu's list, one row a switch. */
export function useSwitchTeamPaletteItem(): CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const words = useLibraosTeamWords();
  const { accounts } = useLibraosTeamAccounts();
  const { canSwitch, switchTo } = useSwitchLibraosTeam();
  if (accounts === null || accounts.length < 2 || !hasTeams(accounts) || !canSwitch) return null;
  return {
    kind: "submenu",
    value: "action:switch-team",
    searchTerms: ["switch", "team", "teams", "account", "company", "libraos"],
    title: gt`Switch team`,
    icon: <ArrowLeftRightIcon className={ICON_CLASS} />,
    addonIcon: <ArrowLeftRightIcon className={ICON_CLASS} />,
    groups: groupTeamAccounts(accounts).map(({ group, accounts: inGroup }) => ({
      value: `teams:${group}`,
      label: words.group(group),
      items: inGroup.map((account): CommandPaletteActionItem => ({
        kind: "action",
        value: `team:${account.accountId}`,
        searchTerms: [account.name, words.role(account)],
        title: account.name,
        description: words.role(account),
        icon: account.current ? (
          <CheckIcon className={ICON_CLASS} />
        ) : (
          <ArrowLeftRightIcon className={ICON_CLASS} />
        ),
        disabled: account.current,
        run: async () => {
          await switchTo(account);
        },
      })),
    })),
  };
}
