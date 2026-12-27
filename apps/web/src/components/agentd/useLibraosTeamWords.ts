import type {
  LibraosTeamAccount,
  LibraosTeamGroup,
  LibraosTeamRole,
  LibraosTeamStatus,
} from "@t3tools/contracts/libraosTeams";
import { useGT } from "gt-react";

/** The words for a Team's roles, groups and states, in the person's language. */
export function useLibraosTeamWords() {
  const gt = useGT();
  const roleOf = (role: LibraosTeamRole, billingOnly = false): string => {
    switch (role) {
      case "owner":
        return billingOnly
          ? gt({
              context: "role in a LibraOS team: owns it, pays, and uses no seat",
            })`Owner (billing only)`
          : gt({ context: "role in a LibraOS team" })`Owner`;
      case "member":
        return gt({ context: "role in a LibraOS team" })`Member`;
      case "viewer":
        return gt({
          context: "role in a LibraOS team: sees use and billing, changes nothing",
        })`Viewer`;
    }
  };
  return {
    roleOf,
    /** An account's role for its person; a managed Team's owner is always billing only. */
    role: (account: Pick<LibraosTeamAccount, "role" | "billingOnly" | "group">) =>
      roleOf(account.role, account.billingOnly || account.group === "managed"),
    group: (group: LibraosTeamGroup): string => {
      switch (group) {
        case "own":
          return gt`Your account`;
        case "managed":
          return gt`Teams you manage`;
        case "member":
          return gt`Your team`;
        case "viewer":
          return gt`Teams you view`;
      }
    },
    status: (status: LibraosTeamStatus): string => {
      switch (status) {
        case "ok":
          return gt({ context: "a LibraOS team's state: nothing needs attention" })`OK`;
        case "payment_failed":
          return gt`Payment failed`;
        case "limit_reached":
          return gt`Limit reached`;
        case "overage_on":
          return gt`Overage on`;
      }
    },
  };
}
