// The desktop's copy of apps/server/src/agentd/commandEnvAliases.ts: the same rule, so a
// `LIBRAOS_NEXT_<NAME>` wins over `T3CODE_<NAME>` in the desktop shell as it does in the server.
const COMMAND_ENV_PREFIX = "LIBRAOS_NEXT_";
const LEGACY_ENV_PREFIX = "T3CODE_";

/** Copies each `LIBRAOS_NEXT_<NAME>` over `T3CODE_<NAME>`. */
export function applyCommandEnvAliases(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): void {
  for (const [key, value] of Object.entries(env)) {
    // Windows variable names are case-insensitive, as its lookups of the old names are.
    const spelled = platform === "win32" ? key.toUpperCase() : key;
    if (value === undefined || !spelled.startsWith(COMMAND_ENV_PREFIX)) continue;
    const name = key.slice(COMMAND_ENV_PREFIX.length);
    if (name.length > 0) env[`${LEGACY_ENV_PREFIX}${name}`] = value;
  }
}

/** The `LIBRAOS_NEXT_<NAME>` spelling of a `T3CODE_<NAME>`. */
export const commandEnvName = (legacyName: string): string =>
  legacyName.replace(/^T3CODE_/, COMMAND_ENV_PREFIX);
