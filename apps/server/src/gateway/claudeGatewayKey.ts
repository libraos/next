import { LIBRAOS_GATEWAY_ORIGIN } from "@t3tools/contracts";

// Which key a Claude Code process sends LibraOS Gateway. The device holds two LibraOS keys after a
// sign-in: the model key this app connected, and a Cloud Workers key the Gateway refuses (403
// key_audience_not_allowed). A key in Claude's settings env, the host's environment or an
// instance's variables could be either, or an older one, so at the Gateway the connected key wins.

/** Claude's endpoint and key variables, from its settings files' env or its process env. */
export interface ClaudeKeyVariables {
  readonly ANTHROPIC_BASE_URL?: string | undefined;
  readonly ANTHROPIC_AUTH_TOKEN?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
}

// Claude Code reads an empty variable as unset.
const nonEmpty = (value: string | undefined) => value?.trim() || undefined;

/**
 * Whether Claude sends LibraOS Gateway its requests; settings env beats the process env. Callers
 * read the connected key only then, so another endpoint never touches the secret store.
 */
export function claudeAtLibraosGateway(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
): boolean {
  const baseUrl = settingsEnv.ANTHROPIC_BASE_URL ?? environment.ANTHROPIC_BASE_URL;
  return URL.parse(baseUrl?.trim() ?? "")?.origin === LIBRAOS_GATEWAY_ORIGIN;
}

/** The connected key when Claude sends LibraOS Gateway its requests. */
function libraosKey(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
  connectedKey: string | undefined,
): string | undefined {
  const key = nonEmpty(connectedKey);
  return key !== undefined && claudeAtLibraosGateway(settingsEnv, environment) ? key : undefined;
}

/**
 * The key Claude Code sends its endpoint: at LibraOS Gateway the key this app connected, whatever
 * else names one; elsewhere, or with none connected, its own, in the order Claude reads it.
 */
export function claudeEndpointKey(
  settingsEnv: ClaudeKeyVariables,
  environment: ClaudeKeyVariables,
  connectedKey: string | undefined,
): string | undefined {
  return (
    libraosKey(settingsEnv, environment, connectedKey) ??
    nonEmpty(settingsEnv.ANTHROPIC_AUTH_TOKEN) ??
    nonEmpty(settingsEnv.ANTHROPIC_API_KEY) ??
    nonEmpty(environment.ANTHROPIC_AUTH_TOKEN) ??
    nonEmpty(environment.ANTHROPIC_API_KEY)
  );
}

/**
 * Makes a Claude Code process at LibraOS Gateway send the connected key: in its environment, minus
 * the ANTHROPIC_AUTH_TOKEN Claude would also send as a Bearer; and in flag-settings env, which can
 * reach the process list, only when a settings file names another key, since that env beats ours.
 */
export function withLibraosClaudeKey(
  settingsEnv: ClaudeKeyVariables,
  environment: NodeJS.ProcessEnv,
  connectedKey: string | undefined,
): {
  readonly environment: NodeJS.ProcessEnv;
  readonly settingsEnv: Readonly<Record<string, string>> | undefined;
} {
  const key = libraosKey(settingsEnv, environment, connectedKey);
  if (key === undefined) return { environment, settingsEnv: undefined };
  const { ANTHROPIC_AUTH_TOKEN: _token, ...rest } = environment;
  const settingsNameAnother =
    nonEmpty(settingsEnv.ANTHROPIC_AUTH_TOKEN) !== undefined ||
    (nonEmpty(settingsEnv.ANTHROPIC_API_KEY) ?? key) !== key;
  return {
    environment: { ...rest, ANTHROPIC_API_KEY: key },
    settingsEnv: settingsNameAnother
      ? { ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: key }
      : undefined,
  };
}
