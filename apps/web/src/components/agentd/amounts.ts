import { useAtomValue } from "@effect/atom-react";
import { libraosMemberCredits } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect } from "react";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { libraosGatewayQueries, libraosTeamQueries } from "../../lib/libraosGatewayState";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { isLibraosTeamMember } from "./libraosAccount.logic";

/** The account last signed in here (null: none), and which accounts were a team member's. */
const Seen = Schema.Struct({
  last: Schema.NullOr(Schema.String),
  member: Schema.Record(Schema.String, Schema.Boolean),
});
type Seen = typeof Seen.Type;
const SEEN_KEY = "libraos:team-member:v1";
const NOTHING_SEEN: Seen = { last: null, member: {} };
const readSeen = () => readLocalStorageValue(SEEN_KEY, NOTHING_SEEN, Seen);

interface SignedInHere {
  /** Null while signed out; undefined until this computer says. */
  readonly account: string | null | undefined;
  /** What LibraOS says of the account now; undefined while it is asked, or doesn't answer. */
  readonly member: boolean | undefined;
  readonly amountsHidden: boolean;
}

const signedInHereAtom = Atom.make((get): SignedInHere => {
  const seen = readSeen();
  const environmentId = get(primaryEnvironmentIdAtom);
  const statusRead = environmentId && get(libraosGatewayQueries.status(environmentId));
  const status = statusRead && Option.getOrNull(AsyncResult.value(statusRead));
  if (!environmentId || !statusRead || !status) {
    const amountsHidden = seen.last !== null && seen.member[seen.last] === true;
    return { account: undefined, member: undefined, amountsHidden };
  }
  if (!status.connected) return { account: null, member: false, amountsHidden: false };
  const account =
    status.account === null
      ? "api-key"
      : `${status.account.email.toLowerCase()}\n${status.account.workspace}`;
  // While any of them is read again, as after a switch, an answer can be another account's.
  const answer = <A, E>(result: AsyncResult.AsyncResult<A, E>) =>
    AsyncResult.isSuccess(result) && !result.waiting && !statusRead.waiting
      ? result.value
      : undefined;
  const credits = answer(get(libraosGatewayQueries.credits(environmentId)));
  const teams = answer(get(libraosTeamQueries.teamAccounts({ environmentId, input: {} })));
  const role = teams && (teams.accounts.find((team) => team.current)?.role ?? null);
  const member = isLibraosTeamMember(credits, role);
  const amountsHidden = member ?? seen.member[account] ?? libraosMemberCredits(credits) !== null;
  return { account, member, amountsHidden };
}).pipe(Atom.withLabel("agentd-signed-in-here"));

const amountsHiddenAtom = Atom.make((get) => get(signedInHereAtom).amountsHidden).pipe(
  Atom.withLabel("agentd-amounts-hidden"),
);

/**
 * Whether money amounts stay out of view: while this computer is signed in to LibraOS as a member
 * of a team, who would read an estimate as the bill (core#2171). Every view with an amount asks
 * here; none works out for itself who is signed in.
 */
export const useAmountsHidden = (): boolean => useAtomValue(amountsHiddenAtom);

/** Keeps what LibraOS last said of the account for the next start, and while it is asked again. */
export function AmountsKeeper() {
  const { account, member } = useAtomValue(signedInHereAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps LibraOS's last answer in this browser for the next start, whose first page shows before it answers
  useEffect(() => {
    if (account === undefined || member === undefined) return;
    const next = (seen: Seen): Seen => ({
      last: account,
      member: account === null ? seen.member : { ...seen.member, [account]: member },
    });
    if (Equal.equals(next(readSeen()), readSeen())) return;
    writeLocalStorageValue(SEEN_KEY, next, NOTHING_SEEN, Seen, { keepRejected: true });
  }, [account, member]);
  return null;
}
