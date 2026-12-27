import { useAtomValue } from "@effect/atom-react";
import type {
  AgentdFolderSync,
  AgentdFolderSyncDeletion,
  AgentdFolderSyncSave,
} from "@t3tools/contracts/agentdFolderSync";
import type { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, useGT, T, useLocale } from "gt-react";
import { FolderCheckIcon, FolderClockIcon, FolderXIcon, XIcon } from "lucide-react";
import { Fragment, type ReactNode, use, useState } from "react";

import { useFileContextMenu } from "../../fileContextMenu";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { Button } from "../ui/button";
import { updateCloudServer } from "./cloudServer";
import {
  answerDeletion,
  bringFolderUpToDate,
  folderProblem,
  startFolder,
  undoSave,
  useFolderOfChat,
} from "./folderSync";
import {
  DISMISSED_STAYS_KEY,
  DismissedStays,
  deletionsToAsk,
  noticeOf,
  partsOfSave,
  saveOfNobody,
  savesOfTurn,
  staysThereToTell,
} from "./folderSync.logic";
import { waitForEnvironment } from "./cloudRun";

const LISTED = 3;

/** "a.txt, b.txt and 3 more", as the person's language joins them. */
export function useFileNames() {
  const gt = useGT();
  const locale = useLocale();
  return (files: ReadonlyArray<string>, total?: number, listed = LISTED) => {
    const shown = files.slice(0, listed);
    const more = (total ?? files.length) - shown.length;
    if (more <= 0) return new Intl.ListFormat(locale, { type: "conjunction" }).format(shown);
    const names = shown.join(", ");
    return gt`${{ names }} and ${{ count: more }} more`;
  };
}

/** Why a folder and its copy aren't in step, in one or two plain sentences. */
export function useFolderNoticeText() {
  const gt = useGT();
  const names = useFileNames();
  return (folder: AgentdFolderSync): string | null => {
    const notice = noticeOf(folder);
    if (notice === null) return null;
    const { name } = folder;
    const files = names(notice.files);
    switch (notice.reason) {
      case "workspace_unreachable":
        return notice.files.length === 0
          ? gt`Your cloud workspace is asleep or offline. What changed there is saved to ${{ name }} once it’s back.`
          : gt`Your cloud workspace is asleep or offline. These are saved to ${{ name }} once it’s back: ${{ files }}.`;
      case "workspace_gone":
        return notice.files.length > 0
          ? gt`Your cloud workspace was removed or disconnected. ${{ name }} on this computer is whole, but changes to these files may not have come back: ${{ files }}.`
          : folder.notBack.turnRunning
            ? gt`Your cloud workspace was removed or disconnected while a chat worked there. ${{ name }} on this computer is whole, but its last changes may not have come back.`
            : gt`Your cloud workspace was removed or disconnected. ${{ name }} on this computer is whole.`;
      case "workspace_older":
        return gt`Your cloud workspace runs an older LibraOS Next, so changes aren’t saved to ${{ name }}.`;
      case "copy_missing":
        return gt`The copy of ${{ name }} is no longer in your cloud workspace. The folder on this computer is whole.`;
      case "workspace_disk_full":
        return gt`Your cloud workspace has no space left, so files from ${{ name }} can’t go there.`;
      case "file_open":
        return gt`${plural(
          { count: notice.files.length },
          {
            one: part`${{ files }} is open in another program. Close it there, and it’s saved by itself.`,
            other: part`${{ files }} are open in another program. Close them there, and they’re saved by themselves.`,
          },
        )}`;
      case "file_denied":
        return gt`LibraOS Next isn’t allowed to read or change ${{ files }}. Check who may open it on this computer.`;
      case "disk_full":
        return gt`This computer’s disk is full. Changes from Cloud are saved to ${{ name }} once there’s space.`;
      case "folder_missing":
        return gt`${{ name }} isn’t where it was. Connect its drive or move the folder back, and saving goes on.`;
      case "too_large":
        return gt`Too large to go to Cloud, which has older versions of these: ${{ files }}.`;
      case "too_many_files":
        return gt`${{ name }} or its copy has more files than Cloud can take, so changes aren’t saved back. Move some files out of it.`;
      case "signed_out":
        return gt`Sign in to LibraOS on this computer, and changes from Cloud are saved to ${{ name }} again.`;
      default:
        return gt`Changes from Cloud can’t be saved to ${{ name }} right now. LibraOS Next tries again by itself.`;
    }
  };
}

/** Why a message would go to an agent that sees older files, before it is sent. */
export function useFolderBehindText() {
  const gt = useGT();
  const names = useFileNames();
  const noticeText = useFolderNoticeText();
  return (folder: AgentdFolderSync): string => {
    const { status } = folder;
    if (status.state === "waiting" && status.reason === "turn_running")
      return status.files.length > 0
        ? gt`Another chat is working on these files in Cloud. Yours go there once it’s done: ${{ files: names(status.files) }}.`
        : gt`Another chat is working on these files in Cloud. What you changed goes there once it’s done.`;
    if (status.state === "waiting" && status.reason === "workspace_unreachable")
      return gt`Your cloud workspace didn’t answer. Try again in a moment.`;
    return noticeText(folder) ?? gt`Some of your latest changes couldn’t go to Cloud yet.`;
  };
}

function Line({
  icon,
  children,
  below,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly below?: ReactNode;
}) {
  return (
    <div className="min-w-0 px-1 text-secondary-label text-sm">
      <div className="flex min-w-0 items-start gap-2">
        <span className="flex h-6 shrink-0 items-center text-icon-muted">{icon}</span>
        <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          {children}
        </div>
      </div>
      {below ? <div className="ms-6 mt-1 space-y-1">{below}</div> : null}
    </div>
  );
}

/** A file of the folder by its name, which opens it on this computer where that is possible. */
function FileHere({
  engine,
  folder,
  path,
}: {
  readonly engine: EnvironmentId;
  readonly folder: AgentdFolderSync;
  readonly path: string;
}) {
  const gt = useGT();
  const menu = useFileContextMenu(engine);
  const target = { environmentId: engine, filePath: path, workspaceRoot: folder.folder };
  if (!menu.capabilities.canOpenDefault) return <span className="wrap-anywhere">{path}</span>;
  return (
    <Button
      size="xs"
      variant="link"
      aria-label={gt`Open ${{ file: path }} on this computer`}
      onClick={() => void menu.activate("open", target)}
      onContextMenu={(event) => {
        event.preventDefault();
        void menu.show(target, { x: event.clientX, y: event.clientY });
      }}
    >
      {path}
    </Button>
  );
}

/** What a turn saved into the folder on this computer: which files, and Undo. */
function SavedLine({
  engine,
  folder,
  save,
}: {
  readonly engine: EnvironmentId;
  readonly folder: AgentdFolderSync;
  readonly save: AgentdFolderSyncSave;
}) {
  const gt = useGT();
  const names = useFileNames();
  const allowed = useAtomValue(agentdEnvironment.folderSyncUndo.permissionAtom(engine));
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  /** Edited here since: the person decides about these, in the versions `asked` stands for. */
  const [question, setQuestion] = useState<{
    readonly edited: ReadonlyArray<string>;
    readonly asked: string;
  } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const { saved, savedTotal, beside, deleted, deletedTotal } = partsOfSave(save);
  const { name } = folder;

  const undo = async (
    choice:
      | { readonly edited: "ask" }
      | { readonly edited: "replace" | "leave"; readonly asked: string },
  ) => {
    setRunning(true);
    setSaid(null);
    try {
      const answer = await undoSave(engine, {
        folderId: folder.folderId,
        saveId: save.saveId,
        ...choice,
      });
      if (answer.kind === "asks") {
        setQuestion(answer);
        if (choice.edited !== "ask")
          setSaid(
            gt`Nothing was undone yet: a file changed while you were deciding. Check the files, then choose again.`,
          );
      } else {
        setQuestion(null);
        const { waiting, left } = answer;
        setSaid(
          waiting.length > 0
            ? gt`Not undone: ${{ files: names(waiting) }}. Close it in other programs, then choose Undo again.`
            : left.length > 0
              ? gt`Left as you edited it: ${{ files: names(left) }}.`
              : null,
        );
      }
    } catch (cause) {
      setSaid(folderProblem(cause));
    }
    setRunning(false);
  };

  const files = [...saved.map((file) => file.path), ...deleted];
  const total = savedTotal + deletedTotal;
  const first = files.slice(0, LISTED);
  const shown = open ? [] : first;
  const more = total - first.length + Math.max(0, beside.length - LISTED);
  const fileHere = (path: string) =>
    deleted.includes(path) ? (
      <span className="wrap-anywhere">{path}</span>
    ) : (
      <FileHere engine={engine} folder={folder} path={path} />
    );
  const undone = save.undo === "undone";
  const title = undone
    ? gt`Undone: ${{ name }} has its earlier files again.`
    : savedTotal > 0
      ? gt`${plural(
          { count: savedTotal },
          {
            one: part`Saved ${{ count: savedTotal }} file to ${{ name }}`,
            other: part`Saved ${{ count: savedTotal }} files to ${{ name }}`,
          },
        )}`
      : deletedTotal > 0
        ? gt`${plural(
            { count: deletedTotal },
            {
              one: part`Deleted ${{ count: deletedTotal }} file from ${{ name }}`,
              other: part`Deleted ${{ count: deletedTotal }} files from ${{ name }}`,
            },
          )}`
        : gt`Both versions are kept in ${{ name }}`;
  return (
    <Line
      icon={<FolderCheckIcon aria-hidden className="size-4" />}
      below={
        <>
          {open && !undone ? (
            <ul className="space-y-0.5">
              {files.map((path) => (
                <li key={path}>{fileHere(path)}</li>
              ))}
              {total > files.length ? (
                <li>{gt`and ${{ count: total - files.length }} more`}</li>
              ) : null}
            </ul>
          ) : null}
          {undone || beside.length === 0 ? null : (
            <div className="max-h-60 space-y-1 overflow-y-auto">
              {(open ? beside : beside.slice(0, LISTED)).map(({ path, of }) => (
                <p key={path} className="wrap-anywhere">
                  {gt`${{ file: of }} was changed here and in Cloud, so yours is untouched. Cloud’s version is beside it:`}{" "}
                  <FileHere engine={engine} folder={folder} path={path} />
                </p>
              ))}
            </div>
          )}
          {question !== null ? (
            <div role="group" aria-label={gt`Undo`} className="space-y-1">
              {/* Names every file, as the answer is for each of them. */}
              <p className="max-h-40 overflow-y-auto wrap-anywhere">
                {gt`You changed ${{ files: names(question.edited, question.edited.length, Infinity) }} since. Put the earlier version back anyway?`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={running}
                  onClick={() => void undo({ edited: "replace", asked: question.asked })}
                >
                  <T>Put it back</T>
                </Button>
                {save.filesTotal > question.edited.length ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={running}
                    onClick={() => void undo({ edited: "leave", asked: question.asked })}
                  >
                    <T>Undo only the others</T>
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setQuestion(null);
                    setSaid(null);
                  }}
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          ) : null}
          {said === null ? null : (
            <p role="status" className="wrap-anywhere">
              {said}
            </p>
          )}
        </>
      }
    >
      <span>{title}</span>
      {undone ? null : (
        <>
          {shown.map((path) => (
            <Fragment key={path}>{fileHere(path)}</Fragment>
          ))}
          {more > 0 ? (
            <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? gt`Show fewer` : gt`and ${{ count: more }} more`}
            </Button>
          ) : null}
          {save.undo === "available" && allowed && question === null ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={running}
              onClick={() => void undo({ edited: "ask" })}
            >
              <T>Undo</T>
            </Button>
          ) : null}
        </>
      )}
    </Line>
  );
}

/** After a turn: what it saved into the folder on this computer. */
export function FolderSavedTimelineRow({ runId }: { readonly runId: RunId }) {
  const { threadRef } = use(TimelineRowCtx);
  const engine = usePrimaryEnvironmentId();
  const folder = useFolderOfChat(threadRef);
  if (threadRef === null || engine === null || folder === null) return null;
  return (
    <div className="space-y-1">
      {savesOfTurn(folder, threadRef.threadId, runId).map((save) => (
        <SavedLine key={save.saveId} engine={engine} folder={folder} save={save} />
      ))}
    </div>
  );
}

/** Files an agent deleted in the copy stay here until the person says. */
function DeletionLine({
  engine,
  folder,
  deletions,
}: {
  readonly engine: EnvironmentId;
  readonly folder: AgentdFolderSync;
  readonly deletions: ReadonlyArray<AgentdFolderSyncDeletion>;
}) {
  const gt = useGT();
  const names = useFileNames();
  const allowed = useAtomValue(agentdEnvironment.folderSyncAnswerDeletion.permissionAtom(engine));
  const [running, setRunning] = useState(false);
  const [said, setSaid] = useState<ReadonlyArray<string>>([]);
  const paths = deletions.map((deletion) => deletion.path);
  const answer = async (choice: "delete" | "keep") => {
    setRunning(true);
    setSaid([]);
    try {
      const { waiting, newer = [] } = await answerDeletion(engine, {
        folderId: folder.folderId,
        paths,
        answer: choice,
        // The answer is about what this line showed, not about what was deleted since.
        versions: Object.fromEntries(
          deletions.flatMap(({ path, version }) =>
            version === undefined ? [] : [[path, version]],
          ),
        ),
      });
      setSaid([
        ...(waiting.length > 0
          ? [
              gt`Not deleted: ${{ files: names(waiting) }}. Close it in other programs, then try again.`,
            ]
          : []),
        ...(newer.length > 0
          ? [
              gt`Not done yet: ${{ files: names(newer) }}. Cloud changed and deleted it again while you were deciding. Check it, then choose again.`,
            ]
          : []),
      ]);
    } catch (cause) {
      setSaid([folderProblem(cause)]);
    }
    setRunning(false);
  };
  const { name } = folder;
  // Every one of them, as the answer is for each.
  const files = names(paths, paths.length, Infinity);
  return (
    <Line
      icon={<FolderXIcon aria-hidden className="size-4" />}
      below={
        said.length === 0
          ? null
          : said.map((each) => (
              <p key={each} role="alert">
                {each}
              </p>
            ))
      }
    >
      <span className="max-h-40 overflow-y-auto wrap-anywhere">
        {gt`${plural(
          { count: paths.length },
          {
            one: part`${{ files }} was deleted in Cloud and is still in ${{ name }}. Delete it here too?`,
            other: part`${{ files }} were deleted in Cloud and are still in ${{ name }}. Delete them here too?`,
          },
        )}`}
      </span>
      {allowed ? (
        <>
          <Button
            size="xs"
            variant="outline"
            disabled={running}
            onClick={() => void answer("delete")}
          >
            <T>Delete here too</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={running}
            onClick={() => void answer("keep")}
          >
            <T>Keep</T>
          </Button>
        </>
      ) : null}
    </Line>
  );
}

/** What the person can do about a reason that doesn't go away by itself. */
export function FolderNoticeAction({
  engine,
  folder,
  onlyFixes = false,
}: {
  readonly engine: EnvironmentId | null;
  readonly folder: AgentdFolderSync;
  /** Leaves out Try again, where the caller has its own. */
  readonly onlyFixes?: boolean;
}) {
  const gt = useGT();
  const [state, setState] = useState<"idle" | "running" | { readonly error: string }>("idle");
  const reason = noticeOf(folder)?.reason;
  const copy = folder.copy;
  const act = async (work: () => Promise<unknown>) => {
    setState("running");
    try {
      await work();
      setState("idle");
    } catch (cause) {
      setState({ error: folderProblem(cause) });
    }
  };
  if (engine === null) return null;
  const action =
    reason === "copy_missing"
      ? {
          label: gt`Copy again`,
          run: () =>
            startFolder({ environmentId: engine, projectId: folder.projectId }, folder.workspace),
        }
      : reason === "workspace_older" && copy !== null
        ? {
            label: gt`Update the workspace`,
            run: () =>
              updateCloudServer(engine, folder.workspace, copy.environmentId, (current) =>
                waitForEnvironment(copy.environmentId, undefined, current),
              ).then(() => bringFolderUpToDate(engine, folder.folderId)),
          }
        : !onlyFixes &&
            (reason === "file_open" || reason === "file_denied" || reason === "disk_full")
          ? { label: gt`Try again`, run: () => bringFolderUpToDate(engine, folder.folderId) }
          : null;
  if (action === null) return null;
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={state === "running"}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => void act(action.run)}
      >
        {action.label}
      </Button>
      {typeof state === "string" ? null : <span role="alert">{state.error}</span>}
    </>
  );
}

const NO_STAYS: DismissedStays = {};

/** In a new chat in the folder: what a workspace that is gone may still have had of it. */
export function useFolderNotBack(folder: AgentdFolderSync | null): ComposerBannerStackItem | null {
  const gt = useGT();
  const noticeText = useFolderNoticeText();
  const [dismissed, setDismissed] = useLocalStorage(DISMISSED_STAYS_KEY, NO_STAYS, DismissedStays);
  if (folder === null || noticeOf(folder)?.reason !== "workspace_gone") return null;
  const { files, turnRunning } = folder.notBack;
  const key = `${folder.folderId}:gone`;
  const known = dismissed[key];
  if (files.length === 0 && !turnRunning) return null;
  if (known !== undefined && files.every((path) => known.includes(path))) return null;
  return {
    id: "folder-not-back",
    variant: "warning",
    icon: <FolderClockIcon className="size-4" aria-hidden="true" />,
    title: gt`Some changes from Cloud may be missing`,
    description: noticeText(folder),
    dismissLabel: gt`Dismiss`,
    onDismiss: () => setDismissed((before) => ({ ...before, [key]: [...files] })),
  };
}

/**
 * At the end of a chat in a folder's copy: a question about deleted files, a save that no turn
 * made, what keeps the folder from being in step, or a result that can't come back. Null when
 * there is nothing to say.
 */
export function useFolderChatEnd(thread: ScopedThreadRef | null): ReactNode {
  const gt = useGT();
  const names = useFileNames();
  const noticeText = useFolderNoticeText();
  const engine = usePrimaryEnvironmentId();
  const folder = useFolderOfChat(thread);
  const [dismissed, setDismissed] = useLocalStorage(DISMISSED_STAYS_KEY, NO_STAYS, DismissedStays);
  if (thread === null || engine === null || folder === null) return null;
  const deleted = deletionsToAsk(folder, thread.threadId);
  const nobodys = saveOfNobody(folder);
  const notice = noticeText(folder);
  const stays = staysThereToTell(folder, dismissed[folder.folderId] ?? []);
  if (deleted.length === 0 && nobodys === null && notice === null && stays.length === 0)
    return null;
  const paths = stays.map((each) => each.path);
  return (
    <div className="space-y-2 pb-4">
      {nobodys === null ? null : (
        <SavedLine key={nobodys.saveId} engine={engine} folder={folder} save={nobodys} />
      )}
      {deleted.length === 0 ? null : (
        <DeletionLine engine={engine} folder={folder} deletions={deleted} />
      )}
      {notice === null ? null : (
        <Line icon={<FolderClockIcon aria-hidden className="size-4" />}>
          <span role="status" className="wrap-anywhere">
            {notice}
          </span>
          <FolderNoticeAction key={folder.folderId} engine={engine} folder={folder} />
        </Line>
      )}
      {stays.length === 0 ? null : (
        <Line icon={<FolderClockIcon aria-hidden className="size-4" />}>
          <span className="wrap-anywhere">
            {stays.every((each) => each.reason === "large")
              ? gt`Too large to save to ${{ name: folder.name }}, so it stays in your cloud workspace: ${{ files: names(paths) }}.`
              : gt`Can’t be saved to ${{ name: folder.name }}, so it stays in your cloud workspace: ${{ files: names(paths) }}.`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Dismiss`}
            onClick={() =>
              setDismissed((known) => ({
                ...known,
                [folder.folderId]: [...(known[folder.folderId] ?? []), ...paths].slice(-200),
              }))
            }
          >
            <XIcon />
          </Button>
        </Line>
      )}
    </div>
  );
}
