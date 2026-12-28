// Settings → Worker providers (libraos/engine#172). Engine holds the bindings; bind, approve,
// cancel and revoke are its owner-only Settings actions, run through a loopback Engine app signed
// in as its person (AgentdWorkerProviders.ts). Nothing here keeps a cookie or a key.
import {
  type AgentdProviderRefusal,
  type AgentdWorkerProvider,
  type AgentdWorkerProviderInput,
  type AgentdWorkerProviders,
  AgentdWorkerTool,
} from "@t3tools/contracts/agentd";
import * as Schema from "effect/Schema";

const isTool = Schema.is(AgentdWorkerTool);

// Engine's dispatch refusals (workerprovider.go): no base URL, or a bound gateway whose key file
// cannot be used. Both name Settings > Worker providers.
const UNBOUND = /provider gateway for an? (\w+) worker needs \S+, which is not set/;
const NO_KEY = /provider gateway for an? (\w+) worker has no usable key/;

/** The tool and problem a refused offer or dispatch names, or null for any other refusal. */
export function providerRefusalOf(message: string): AgentdProviderRefusal | null {
  for (const [pattern, problem] of [
    [UNBOUND, "unbound"],
    [NO_KEY, "key"],
  ] as const) {
    const tool = pattern.exec(message)?.[1];
    if (tool !== undefined && isTool(tool)) return { tool, problem };
  }
  return null;
}

/** An endpoint as shown: its origin only, never a path, user or query. */
function providerOrigin(url: string): string {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? "an unreadable address" : origin;
  } catch {
    return "an unreadable address";
  }
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** `provider status --json` as Settings shows it: origins, and whether a key file is set. */
export function workerProvidersOf(stdout: string): AgentdWorkerProviders {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { supported: false, tools: [] };
  }
  const tools = record(parsed).tools;
  if (!Array.isArray(tools)) return { supported: false, tools: [] };
  return {
    supported: true,
    tools: tools.flatMap((raw): ReadonlyArray<AgentdWorkerProvider> => {
      const row = record(raw);
      if (!isTool(row.tool)) return [];
      const tool = row.tool;
      const base = text(row.base_url);
      const requests = Array.isArray(row.requests) ? row.requests : [];
      return [
        {
          tool,
          origin: base === null ? null : providerOrigin(base),
          hasKeyFile: text(row.key_file) !== null,
          usable: row.usable === true,
          keyProblem: text(row.key_problem),
          requests: requests.flatMap((entry) => {
            const request = record(entry);
            const approval = text(request.approval);
            const url = text(request.url);
            if (approval === null || url === null || request.tool !== tool) return [];
            return [
              {
                approval,
                url,
                origin: providerOrigin(url),
                keyFile: text(request.key_file),
                requester: text(request.requester),
              },
            ];
          }),
        },
      ];
    }),
  };
}

/** The body of Engine's Settings action; the key goes in `gateway_key` and nowhere else. */
export function providerSettingsBody(input: AgentdWorkerProviderInput): Record<string, string> {
  switch (input.action) {
    case "bind":
      return {
        action: "provider_bind",
        tool: input.tool,
        url: input.url,
        ...(input.key === undefined ? {} : { gateway_key: input.key }),
      };
    case "approve":
      return {
        action: "provider_approve",
        id: input.id,
        tool: input.tool,
        url: input.url,
        shown_key_file: input.shownKeyFile ?? "",
        ...(input.key === undefined ? {} : { gateway_key: input.key }),
      };
    case "cancel":
      return { action: "provider_cancel", id: input.id };
    case "revoke":
      return { action: "provider_revoke", tool: input.tool };
  }
}

/** Registers a checkout as the person's own; its routing stays Engine's default. */
export const checkoutAddJson = (dir: string): string =>
  JSON.stringify({ action: "checkout_add", dir });

export const providerSettingsJson = (input: AgentdWorkerProviderInput): string =>
  JSON.stringify(providerSettingsBody(input));

const SIGN_IN = /^Sign in as (\S+) \(good once, for 2 minutes\): (\S+)$/;
const NO_LINK = /no sign-in link: (.+)$/;

export type AppLine =
  | { readonly kind: "signed-in"; readonly user: string; readonly path: string }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A line `libraos-engine app --no-open --port PORT` prints: its one-time sign-in link, which must
 * be on 127.0.0.1 at the port this server chose, or why it made none. Null for any other line.
 */
export function appLineOf(line: string, port: number): AppLine | null {
  const trimmed = line.trim();
  const refused = NO_LINK.exec(trimmed);
  if (refused !== null) return { kind: "refused", message: refused[1]! };
  if (trimmed.startsWith("error:")) return { kind: "refused", message: trimmed.slice(6).trim() };
  const signIn = SIGN_IN.exec(trimmed);
  if (signIn === null) return null;
  let link: URL;
  try {
    link = new URL(signIn[2]!);
  } catch {
    return {
      kind: "refused",
      message: "LibraOS Engine printed a sign-in link that can't be read.",
    };
  }
  if (
    link.protocol !== "http:" ||
    link.hostname !== "127.0.0.1" ||
    link.port !== String(port) ||
    link.pathname !== "/login" ||
    !/^[0-9a-f]{16,128}$/.test(link.searchParams.get("code") ?? "")
  ) {
    return { kind: "refused", message: "LibraOS Engine's sign-in link isn't on this computer." };
  }
  return { kind: "signed-in", user: signIn[1]!, path: `${link.pathname}${link.search}` };
}

/** The `name=value` of each cookie a sign-in sets, as one Cookie header. */
export function cookieHeaderOf(setCookie: ReadonlyArray<string>): string | null {
  const pairs = setCookie
    .map((header) => header.split(";")[0]?.trim() ?? "")
    .filter((pair) => /^[^=\s]+=[^;\s]*$/.test(pair));
  return pairs.length === 0 ? null : pairs.join("; ");
}

/** Engine's `{"error": "... (CODE)"}`, as a sentence; never carries the key that was pasted. */
export function providerErrorOf(status: number, body: string, key: string | undefined): string {
  let said: string | null = null;
  try {
    said = text(record(JSON.parse(body)).error);
  } catch {
    said = null;
  }
  const code = said === null ? null : (/\((provider_[a-z_]+)\)$/.exec(said)?.[1] ?? null);
  const message =
    (code === null ? null : PROVIDER_REFUSALS[code]) ??
    said ??
    `LibraOS Engine refused the change (HTTP ${status}).`;
  return redactKey(message, key);
}

/** Removes a pasted key from text that will be shown or logged. */
export function redactKey(message: string, key: string | undefined): string {
  return key === undefined || key.length < 4 ? message : message.replaceAll(key, "[key]");
}

// Who-asked refusals read as sentences; the rest keep Engine's own words.
const PROVIDER_REFUSALS: Record<string, string> = {
  provider_not_owner: "Only an owner of this LibraOS Engine can change worker providers.",
  provider_shared_token: "Sign in as an owner to change worker providers.",
  provider_agent_session: "An AI session can ask for a provider, but only an owner approves it.",
  provider_worker: "A worker can't change worker providers.",
  provider_own_request:
    "You filed this request from your own terminal, so another owner approves it, or use Bind.",
  provider_read_only: "This LibraOS Engine is read-only, so worker providers can't change here.",
  provider_changed_since_shown: "The request changed since it was shown. Look at it again.",
  provider_not_pending: "This request was already answered or replaced.",
};
