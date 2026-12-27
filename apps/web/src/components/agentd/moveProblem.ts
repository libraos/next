import type { ThreadHandoffRefusal } from "@t3tools/contracts/peerLink";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

/** What a move that didn't happen says of itself: its error, or the chat's failed handoff. */
interface MoveFailure {
  readonly code?: string | undefined;
  readonly unanswered?: true | undefined;
  /** The server's own words, in English. */
  readonly message: string;
}

const REFUSALS: Readonly<Record<ThreadHandoffRefusal, string>> = {
  not_found: msg("This chat couldn’t be read. Close this and try again."),
  archived: msg("This chat is archived. Unarchive it, then try again."),
  limited_link: msg(
    "This chat came here over a limited link. Make it a normal thread first, then try again.",
  ),
  already_moving: msg("This chat is already moving, or has moved."),
  not_linked: msg("This computer isn’t linked to your cloud workspace any more. Try again."),
  project_required: msg(
    "Your cloud workspace doesn’t have this chat’s project. Add it there, then try again.",
  ),
  message_sent: msg(
    "A message was sent in this chat in the meantime, so it stays on this computer. To move it now, try again.",
  ),
  subagents_working: msg(
    "Subagents are still working in this chat. Wait until they finish, or stop them, then try again.",
  ),
  not_git: msg("This chat’s folder isn’t a Git repository with a commit, so it can’t move."),
  too_large: msg(
    "This chat has more work that isn’t pushed than a move takes. Push its branch, then try again.",
  ),
  git_state: msg("Something in this project’s Git repository has to change before the chat moves."),
  folder: msg("This chat’s folder can’t go along as it is."),
  refused_there: msg("Your cloud workspace didn’t take the chat."),
};

/** Those whose own words say more: what has to change, or what the workspace answered. */
const WITH_DETAIL: ReadonlySet<string> = new Set<ThreadHandoffRefusal>([
  "git_state",
  "folder",
  "refused_there",
]);

/**
 * Why a chat didn't move to Cloud, in the person's language (core#2258). `detail` is what its
 * server or the workspace said, in English, where the sentence alone doesn't say what to do.
 */
export function moveProblem(
  m: MessageResolver,
  { code, unanswered, message }: MoveFailure,
): { readonly error: string; readonly detail?: string } {
  if (unanswered)
    return { error: m(msg("Your cloud workspace didn’t answer. Try again in a moment.")) };
  const known = Object.entries(REFUSALS).find(([each]) => each === code)?.[1];
  const error = m(known ?? msg("The chat couldn’t be moved to Cloud."));
  const says = known === undefined || WITH_DETAIL.has(code!);
  return { error, ...(says && message !== "" ? { detail: message } : {}) };
}
