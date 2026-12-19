import { isLibraosGatewayInstanceId, type ServerProvider } from "@t3tools/contracts";

const NONE: ReadonlySet<string> = new Set();

export const hasLibraosGateway = (providers: ReadonlyArray<ServerProvider>) =>
  providers.some((provider) => isLibraosGatewayInstanceId(provider.instanceId));

/**
 * What a Cloud workspace's composer offers (core#2078): its own providers, and while it lacks the
 * LibraOS Gateway, this computer's Gateway agents with the models this computer's Gateway has.
 * `borrowed` names those: a Send with one gets the workspace its key first. Unchanged, the same
 * array, for any other machine or one whose providers aren't read yet.
 */
export function withCloudGateway(
  own: ReadonlyArray<ServerProvider>,
  here: ReadonlyArray<ServerProvider> | undefined,
): CloudGatewayProviders {
  if (here === undefined || own.length === 0 || hasLibraosGateway(own)) return unchanged(own);
  // The same lists give the same answer, so a composer reading it each render settles.
  const cached = combined.get(own)?.get(here);
  if (cached !== undefined) return cached;
  const gateway = here.filter(
    (provider) => provider.enabled && isLibraosGatewayInstanceId(provider.instanceId),
  );
  const answer =
    gateway.length === 0
      ? unchanged(own)
      : {
          providers: [...own, ...gateway],
          borrowed: new Set(gateway.map((provider) => provider.instanceId)),
        };
  let byHere = combined.get(own);
  if (byHere === undefined) combined.set(own, (byHere = new WeakMap()));
  byHere.set(here, answer);
  return answer;
}

interface CloudGatewayProviders {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly borrowed: ReadonlySet<string>;
}

const combined = new WeakMap<
  ReadonlyArray<ServerProvider>,
  WeakMap<ReadonlyArray<ServerProvider>, CloudGatewayProviders>
>();
const alone = new WeakMap<ReadonlyArray<ServerProvider>, CloudGatewayProviders>();

function unchanged(own: ReadonlyArray<ServerProvider>): CloudGatewayProviders {
  let answer = alone.get(own);
  if (answer === undefined) alone.set(own, (answer = { providers: own, borrowed: NONE }));
  return answer;
}

/**
 * `settings` with this computer's Gateway instances (`here`) it lacks, so the borrowed agents are
 * enabled; the same object for the same inputs, and `settings` itself when none is missing.
 */
export function withGatewayInstances<S extends { readonly providerInstances: object }>(
  settings: S,
  here: Readonly<Record<string, unknown>>,
): S {
  const cached = settingsCache.get(settings)?.get(here);
  if (cached !== undefined) return cached as S;
  const missing = Object.entries(here).filter(
    ([id]) => isLibraosGatewayInstanceId(id) && !Object.hasOwn(settings.providerInstances, id),
  );
  const answer =
    missing.length === 0
      ? settings
      : {
          ...settings,
          providerInstances: { ...settings.providerInstances, ...Object.fromEntries(missing) },
        };
  let byHere = settingsCache.get(settings);
  if (byHere === undefined) settingsCache.set(settings, (byHere = new WeakMap()));
  byHere.set(here, answer);
  return answer;
}

const settingsCache = new WeakMap<object, WeakMap<object, object>>();

/** A thread on the machine runs now, so restarting its server would stop it. */
export const runsAThread = (threads: ReadonlyArray<{ readonly status: string }>) =>
  threads.some((thread) =>
    ["preparing", "queued", "starting", "running", "waiting"].includes(thread.status),
  );
