import { T } from "gt-react";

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
