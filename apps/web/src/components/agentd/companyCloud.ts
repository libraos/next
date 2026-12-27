import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react";
import { useEffect } from "react";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { libraosGatewayQueries } from "../../lib/libraosGatewayState";
import { libraosAccountKey } from "../../lib/libraosGatewayState.logic";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  COMPANY_ACCOUNTS_KEY,
  CompanyAccounts,
  type CompanyCloud,
  companyAccount,
  companyCloudOf,
  isOwnChoice,
  NO_ACCOUNTS,
  rememberedCompany,
  sameCompanyCloud,
} from "./companyCloud.logic";

const NONE: CompanyCloud = { state: "none", account: null };

/**
 * From this computer's sign-in. The balance is read for every account: it names a company gateway
 * also when the plans, which say Enterprise, couldn't be read.
 */
const companyCloudAtom = Atom.make((get): CompanyCloud => {
  const engine = get(primaryEnvironmentIdAtom);
  if (engine === null) return NONE;
  const accounts = readLocalStorageValue(COMPANY_ACCOUNTS_KEY, NO_ACCOUNTS, CompanyAccounts);
  const status = Option.getOrNull(AsyncResult.value(get(libraosGatewayQueries.status(engine))));
  // Another account signed in here a moment ago: what was read before says nothing of its gateway.
  const now = get(libraosGatewayQueries.answeredAccount(engine))?.account;
  if (now !== undefined && libraosAccountKey(now) !== libraosAccountKey(status?.account ?? null))
    return now === null ? NONE : { state: "unread", account: companyAccount(now) };
  const last = status === null ? rememberedCompany(accounts) : null;
  if (last !== null) return { state: "unread", account: last };
  if (status === null || status.account === null) return NONE;
  const account = companyAccount(status.account);
  const credits = get(libraosGatewayQueries.credits(engine));
  const previous = Option.getOrNull(get.self<CompanyCloud>());
  // Read again after a sign-in or a switch, the last answer is still the account's before it. Nor
  // does what is remembered of this one count then: Engine can still hold the other one's key.
  const known = previous?.account === account && previous.state !== "unread";
  const waits = known && previous.state === "signIn";
  // A sign-in for this account answered since: that one is needed no longer says anything.
  const signedInAt = waits ? get(libraosGatewayQueries.answeredAt(engine)) : null;
  const signedIn =
    signedInAt !== null && AsyncResult.isSuccess(credits) && credits.timestamp < signedInAt;
  // A read that failed doesn't take the sign-in's place.
  if (waits && AsyncResult.isFailure(credits)) return previous;
  const answered = !AsyncResult.isInitial(credits) && (!credits.waiting || known) && !signedIn;
  const switched = !AsyncResult.isInitial(credits) && previous !== null && !answered;
  const next = companyCloudOf({
    account,
    expected: status.enterprise === true || status.enterpriseUnread === true,
    credits: answered && AsyncResult.isSuccess(credits) ? credits.value : undefined,
    reading: !answered || (credits.waiting && AsyncResult.isSuccess(credits)),
    remembered: switched ? undefined : accounts[account],
  });
  return previous !== null && sameCompanyCloud(previous, next) ? previous : next;
}).pipe(Atom.withLabel("agentd-company-cloud"));
const noCompanyCloudAtom = Atom.make(NONE).pipe(Atom.withLabel("agentd-company-cloud:off"));

function remember(company: CompanyCloud) {
  const { account } = company;
  // Nothing can be used there before the sign-in, so it is no answer for the next start either.
  if (account === null || company.state === "unread" || company.state === "signIn") return;
  const now = company.state === "none" ? null : { ...company.limits, origin: company.origin };
  const known = readLocalStorageValue(COMPANY_ACCOUNTS_KEY, NO_ACCOUNTS, CompanyAccounts)[account];
  if (Equal.equals(known, now)) return;
  writeLocalStorageValue(
    COMPANY_ACCOUNTS_KEY,
    (accounts) => ({ ...accounts, [account]: now }),
    NO_ACCOUNTS,
    CompanyAccounts,
  );
}

// As Run on → Cloud: only the desktop app connects a workspace.
export const companyCloudHere = () =>
  window.desktopBridge ? companyCloudAtom : noCompanyCloudAtom;

export const readCompanyCloud = () => appAtomRegistry.get(companyCloudHere());

/** Read only while `enabled`, as for a new thread's draft. */
export function useCompanyCloud(enabled: boolean): CompanyCloud {
  const company = useAtomValue(enabled ? companyCloudHere() : noCompanyCloudAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps LibraOS's last answer for the next start, whose first chat can be sent before it answers
  useEffect(() => remember(company), [company]);
  return company;
}

/** Asks again who is signed in here and, for a chat on `company`, where its gateway stands. */
export async function readCompanyCloudAgain(company: boolean): Promise<CompanyCloud> {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  const options = { reportFailure: false, refresh: true };
  if (engine !== null) {
    const { status, credits } = libraosGatewayQueries;
    await executeAtomQuery(appAtomRegistry, status(engine), options);
    if (company) await executeAtomQuery(appAtomRegistry, credits(engine), options);
  }
  return readCompanyCloud();
}

/** The LibraOS account signed in here, whose Cloud it is when that isn't the company's. */
export function readSignedIn(): string | null {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (engine === null) return null;
  return appAtomRegistry.get(libraosGatewayQueries.signedIn(engine))?.email ?? null;
}

const POLL_MS = 2_000;
// LibraOS Engine sets the key in seconds once it can; one it refuses is asked a few times more.
const WAIT_MS = { pending: 90_000, refused: 15_000, unread: 20_000 };

/**
 * Waits until the company gateway is set up here, or it is known that none is or that the person
 * has to sign in for it, or not in time.
 */
export async function settleCompanyCloud(
  onWait: (company: CompanyCloud) => void,
  stillWanted: () => boolean,
): Promise<CompanyCloud> {
  const started = Date.now();
  for (let asked = false; ; asked = true) {
    const company = readCompanyCloud();
    const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
    if (engine === null || (company.state !== "unread" && company.state !== "pending"))
      return company;
    const kind =
      company.state === "unread" ? "unread" : company.problem === null ? "pending" : "refused";
    const waited = Date.now() - started;
    if (waited > WAIT_MS[kind] || !stillWanted()) return company;
    onWait(company);
    // The server sets the key as it answers.
    if (asked) await new Promise((resolve) => window.setTimeout(resolve, POLL_MS));
    await executeAtomQuery(appAtomRegistry, libraosGatewayQueries.credits(engine), {
      reportFailure: false,
      refresh: true,
    });
  }
}

const companyLeaves = (waits: (company: CompanyCloud) => boolean) =>
  new Promise<void>((resolve) => {
    const settle = (company: CompanyCloud) => {
      if (waits(company)) return;
      stop();
      resolve();
    };
    const stop = appAtomRegistry.subscribe(companyCloudHere(), settle);
    settle(readCompanyCloud());
  });

/** Done once the person signed in for the account in use, or another one is. */
export const companySignedIn = () => companyLeaves(({ state }) => state === "signIn");

/** Done once this computer no longer keeps to the person's own gateway, or another account is in use. */
export const ownChoiceLeft = () => companyLeaves(isOwnChoice);

/** Why a chat for the company gateway can't start yet. */
export const companyCloudProblem = (company: CompanyCloud) =>
  company.state === "unread"
    ? m(msg("LibraOS hasn’t said yet where your chats run. You can also choose a place in Run on."))
    : company.state === "pending" && company.problem !== null
      ? m(msg`LibraOS Engine couldn’t take your company gateway: ${{ reason: company.problem }}`)
      : isOwnChoice(company)
        ? m(
            msg(
              "You set or removed the gateway on this computer yourself, so your company gateway isn’t used. You can bring it back in Settings → Workspaces.",
            ),
          )
        : m(
            msg(
              "Your company gateway isn’t set up on this computer yet. You can also choose another place in Run on.",
            ),
          );
