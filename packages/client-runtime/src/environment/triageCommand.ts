import type { ServerConfig } from "@t3tools/contracts/server";

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * What to type on the server's machine to start triage there. A server from the install script
 * reports its own launcher, which may be named `t3` or `lnext`; no other install reports one.
 */
export function triageCliCommand(
  config: Pick<ServerConfig, "environment"> | null | undefined,
): string {
  const installation = config?.environment.capabilities.serverInstallation;
  return installation?.kind === "t3-launcher"
    ? `${quote(installation.launcher)} triage --base-dir ${quote(installation.baseDir)}`
    : "libraos triage";
}
