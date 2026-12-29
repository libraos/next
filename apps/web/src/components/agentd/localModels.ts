import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { libraosGatewayQueries } from "../../lib/libraosGatewayState";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";

// The owner of an Enterprise team can turn off LibraOS models on the team's own computers
// (cloud#1043). LibraOS refuses the calls; this app says so before they are made.

interface LocalModels {
  /** This computer while LibraOS models are turned off on it; null while they are allowed. */
  readonly offOn: EnvironmentId | null;
  /** When LibraOS last said so, either way; null before it did for the account in use. */
  readonly readAt: number | null;
  /** The account's team is on a company gateway, whose owner can turn them off and on. */
  readonly onCompanyGateway: boolean;
}
const UNREAD: LocalModels = { offOn: null, readAt: null, onCompanyGateway: false };

const localModelsAtom = Atom.make((get): LocalModels => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return UNREAD;
  const status = Option.getOrNull(AsyncResult.value(get(libraosGatewayQueries.status(engine))));
  if (status?.connected !== true) return UNREAD;
  const credits = get(libraosGatewayQueries.credits(engine));
  // A read that failed, or is under way, leaves what the one before it said.
  const last = AsyncResult.isFailure(credits)
    ? Option.getOrNull(credits.previousSuccess)
    : AsyncResult.isSuccess(credits)
      ? credits
      : null;
  const signedInAt = get(libraosGatewayQueries.answeredAt(engine));
  // Said of the account before a sign-in or a switch, it says nothing of this one.
  if (last === null || (signedInAt !== null && last.timestamp < signedInAt)) return UNREAD;
  return {
    offOn: last.value?.localModels === false ? engine : null,
    readAt: last.timestamp,
    onCompanyGateway: last.value?.gateway !== undefined,
  };
}).pipe(Atom.withLabel("agentd-local-models"));
const notReadAtom = Atom.make(UNREAD).pipe(Atom.withLabel("agentd-local-models:off"));

/** Read only while `enabled`, as on this computer. */
export const useLocalModels = (enabled: boolean): LocalModels =>
  useAtomValue(enabled ? localModelsAtom : notReadAtom);

/** The computer LibraOS models are turned off on, if any. */
export const readModelsOffOn = () => appAtomRegistry.get(localModelsAtom).offOn;
