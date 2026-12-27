import { isLibraosJobApi, LIBRAOS_GITHUB_APP_INSTALL_URL } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, Var } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { isElectron } from "../../env";
import { useAgentdCloudAccount } from "../../lib/agentdState";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";

export { isLibraosJobApi };

/** A link styled as a button: the desktop opens it in the system browser, the web build follows it. */
export function ExternalLinkButton({
  href,
  children,
}: {
  readonly href: string;
  readonly children: ReactNode;
}) {
  const open = isElectron
    ? (event: MouseEvent) => {
        event.preventDefault();
        void ensureLocalApi().shell.openExternal(href);
      }
    : undefined;
  return (
    <Button
      size="xs"
      variant="outline"
      render={<a href={href} target="_blank" rel="noopener noreferrer" />}
      onClick={open}
    >
      {children}
      <ExternalLinkIcon aria-hidden />
    </Button>
  );
}

export function InstallGitHubAppButton({ url }: { readonly url?: string | null } = {}) {
  return (
    <ExternalLinkButton href={url ?? LIBRAOS_GITHUB_APP_INSTALL_URL}>
      <T>Install the GitHub App</T>
    </ExternalLinkButton>
  );
}

/** Why a LibraOS cloud task needs the GitHub App on its repository, with the install page. */
export function GitHubAppNeeded({
  repository,
  alert = false,
  install = true,
  installUrl = null,
}: {
  /** OWNER/REPO; null names "this repository". */
  readonly repository: string | null;
  /** The App is known to be missing, not only required. */
  readonly alert?: boolean;
  /** False where the install button already sits beside this. */
  readonly install?: boolean;
  readonly installUrl?: string | null;
}) {
  return (
    <div className="space-y-1.5 text-xs">
      <p role={alert ? "alert" : undefined}>
        {repository === null ? (
          <T>Cloud tasks need the LibraOS GitHub App on this repository.</T>
        ) : (
          <T>
            Cloud tasks need the LibraOS GitHub App on <Var>{repository}</Var>.
          </T>
        )}
      </p>
      {install ? <InstallGitHubAppButton url={installUrl} /> : null}
      <p className="text-muted-foreground">
        <T>
          An organization owner or repository admin installs it. Anyone else can request it on the
          same page.
        </T>
      </p>
    </div>
  );
}

/** A finished cloud task's Job API is LibraOS's, as this environment's agentd is set up now. */
export function useLibraosJobApi(environmentId: EnvironmentId): boolean {
  return isLibraosJobApi(useAgentdCloudAccount(environmentId).data?.setupUrl);
}
