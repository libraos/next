import { T, useGT } from "gt-react";

import { ExternalLinkButton } from "../GitHubAppInstall";
import { libraosConsoleUrl } from "../libraosConsole";

/** The account's plans have no remote access: what to do about it, with the Plans page. */
export function RelayPlanNotice() {
  return (
    <span role="alert" className="block space-y-2">
      <span className="block text-destructive">
        <T>
          Remote access isn&apos;t included in your LibraOS plan. Choose a plan that includes it on
          Plans.
        </T>
      </span>
      <ExternalLinkButton href={libraosConsoleUrl("/plans")}>
        <T>Open Plans</T>
      </ExternalLinkButton>
    </span>
  );
}

/** The computer already has as many devices as the plan allows: what to do about it. */
export function RelayDeviceLimitNotice() {
  return (
    <span role="alert" className="block space-y-2">
      <span className="block text-destructive">
        <T>
          That computer already has as many phones and browsers as your LibraOS plan allows. Remove
          one in Settings → Phone on that computer, or choose a plan with more on Plans.
        </T>
      </span>
      <ExternalLinkButton href={libraosConsoleUrl("/plans")}>
        <T>Open Plans</T>
      </ExternalLinkButton>
    </span>
  );
}

/**
 * The Console refused this computer for its other computers: the plan's are used up, or another
 * one has this computer's id. Either way the way out is My computers.
 */
export function RelayComputersNotice({
  reason,
}: {
  readonly reason: "too_many_computers" | "environment_in_use";
}) {
  const gt = useGT();
  return (
    <span role="alert" className="block space-y-2">
      <span className="block text-destructive">
        {reason === "too_many_computers" ? (
          <T>
            Your LibraOS plan&apos;s computers are all in use, so remote access wasn&apos;t turned
            on. Remove one on My computers, then turn it on again.
          </T>
        ) : (
          <T>
            Another computer on your LibraOS account has this computer&apos;s id, so remote access
            wasn&apos;t turned on. Remove it on My computers, then turn it on again.
          </T>
        )}
      </span>
      <ExternalLinkButton href={libraosConsoleUrl("/computers")}>
        {gt`Open My computers`}
      </ExternalLinkButton>
    </span>
  );
}
