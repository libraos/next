import type { LibraosTeamAccount } from "@t3tools/contracts/libraosTeams";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useLibraosSignIn } from "../../lib/libraosGatewayState";
import { allTeamsShownTo, hasTeams, rememberAllTeamsShown } from "./libraosTeams.logic";

/**
 * Someone signing in here for the first time with two or more Teams lands on All teams, once per
 * email. Only a sign-in made in this window counts, so an update never moves anyone off the page
 * they are on.
 */
export function useAllTeamsOnFirstSignIn(
  email: string | null,
  accounts: ReadonlyArray<LibraosTeamAccount> | null,
) {
  const navigate = useNavigate();
  const { signedIn } = useLibraosSignIn();
  const ready = email !== null && accounts !== null && accounts.length >= 2 && hasTeams(accounts);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Teams arrive from Console after the sign-in the browser approved; the page follows once they are read
  useEffect(() => {
    if (!ready || !signedIn || email === null || allTeamsShownTo(email)) return;
    rememberAllTeamsShown(email);
    void navigate({ to: "/settings/team", search: { view: "all" } });
  }, [ready, email, signedIn, navigate]);
}
