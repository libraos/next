import type { AgentdWorkspaceDefaults } from "@t3tools/contracts/agentd";
import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";

type Defaults = Extract<AgentdWorkspaceDefaults, { state: "read" }>;

/**
 * Where a new workspace would open, or what is missing before one can. Engine picks one source: a
 * gateway key of the person's own when it holds one, else the LibraOS account.
 */
export type WorkspaceSource =
  | { readonly kind: "cloud" }
  | { readonly kind: "gateway"; readonly origin: string | null }
  /** Nobody is signed in and no gateway key is saved. */
  | { readonly kind: "signIn" }
  /** Signed in, but Engine here was never given the account: one approval in the browser fixes it. */
  | { readonly kind: "finishSignIn" }
  /** Signed in and Engine has the account, yet it names nothing to open with. */
  | { readonly kind: "none" };

/**
 * Whether Engine holds a key for a gateway of its own. The company gateway's, which the sign-in set,
 * is the account's too, as LibraOS Cloud's is (core#2155).
 */
export const holdsGatewayKey = ({ credential, provider, gateway }: Defaults): boolean =>
  credential === "key_file" ||
  (credential === "account" &&
    provider === "gateway" &&
    gateway !== null &&
    gateway !== libraosGatewayOrigin());

export function workspaceSource(
  defaults: Defaults,
  account: {
    readonly signedOut: boolean;
    /** Engine holds the account's credential; null while unread. */
    readonly linked: boolean | null;
    /** This app can hand Engine the account from a browser approval. */
    readonly canLink: boolean;
  },
): WorkspaceSource {
  if (holdsGatewayKey(defaults)) return { kind: "gateway", origin: defaults.gateway };
  if (defaults.credential === "account") return { kind: "cloud" };
  if (account.signedOut) return { kind: "signIn" };
  return account.linked === false && account.canLink ? { kind: "finishSignIn" } : { kind: "none" };
}

/** A gateway's address as people say it: its host, or the text itself when it is no URL. */
export function gatewayHost(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}
