import { useAtomValue } from "@effect/atom-react";
import type { AgentdFolderSyncStays } from "@t3tools/contracts/agentdFolderSync";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { part, plural, T, useGT } from "gt-react";
import type { ComponentProps } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { folderPlanAtom, useFolderHere } from "./folderSync";
import { type AllowedCheck, staysByReason } from "./folderSync.logic";
import { useFileNames } from "./FolderSyncLines";

/** What stays on this computer, one line a reason. */
export function FolderStays({
  stays,
  total,
}: {
  readonly stays: ReadonlyArray<AgentdFolderSyncStays>;
  readonly total: number;
}) {
  const gt = useGT();
  const names = useFileNames();
  const label = (reason: AgentdFolderSyncStays["reason"], files: string) => {
    switch (reason) {
      case "credentials":
        return gt`Files that can hold passwords or keys: ${{ files }}`;
      case "large":
        return gt`Too large: ${{ files }}`;
      case "unreadable":
        return gt`Can’t be opened: ${{ files }}`;
      case "name":
        return gt`Names that not every computer can use: ${{ files }}`;
      case "link":
        return gt`Links to somewhere else: ${{ files }}`;
      case "ignored":
        return gt`Left out by a .gitignore file: ${{ files }}`;
      case "packages":
        return gt`Downloaded packages: ${{ files }}`;
      case "git":
        return gt`Git’s own history: ${{ files }}`;
    }
  };
  if (stays.length === 0) return null;
  return (
    <div>
      <p>
        <T>These stay on this computer:</T>
      </p>
      <ul className="mt-1 list-disc space-y-1 ps-5 text-muted-foreground">
        {staysByReason(stays).map(({ reason, paths }) => (
          <li key={reason} className="wrap-anywhere">
            {label(reason, names(paths))}
          </li>
        ))}
        {total > stays.length ? <li>{gt`and ${{ count: total - stays.length }} more`}</li> : null}
      </ul>
    </div>
  );
}

/** How much of the folder goes. */
export function FolderSize({ check }: { readonly check: AllowedCheck }) {
  const gt = useGT();
  const size = formatBytes(check.bytes);
  return (
    <p>
      {gt`${plural(
        { count: check.files },
        {
          one: part`${{ count: check.files }} file, ${{ size }}`,
          other: part`${{ count: check.files }} files, ${{ size }}`,
        },
      )}`}
    </p>
  );
}

/** How far the first copy is, once there is something to count. */
export function FolderCopyCount({ folder }: { readonly folder: ScopedProjectRef }) {
  const gt = useGT();
  const status = useFolderHere(folder)?.status;
  return status?.state === "syncing" && status.step === "to_cloud" && status.files > 0
    ? gt`${{ done: status.filesDone }} of ${{ files: status.files }} files`
    : null;
}

/** The question for the folder of a chat that is about to go, with what would go now. */
export function FolderCopyQuestion({
  folder,
  ...answers
}: { readonly folder: ScopedProjectRef } & Pick<
  ComponentProps<typeof FolderCopyDialog>,
  "onCopy" | "onHere" | "onClose"
>) {
  const plan = useAtomValue(folderPlanAtom(folder, true));
  return plan.kind === "copy" && plan.ask !== null ? (
    <FolderCopyDialog check={plan.ask} {...answers} />
  ) : null;
}

/** Asked once for a folder: whether its chats run in Cloud, on a copy. */
function FolderCopyDialog({
  check,
  onCopy,
  onHere,
  onClose,
}: {
  readonly check: AllowedCheck;
  readonly onCopy: () => void;
  readonly onHere: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { name } = check;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Copy ${{ name }} to Cloud?`}</DialogTitle>
          <DialogDescription>
            <T>
              This folder is copied to your cloud workspace, where the agent works on it. What it
              changes is saved back to the folder on this computer by itself.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3 text-sm">
            <FolderSize check={check} />
            <FolderStays stays={check.stays} total={check.staysTotal} />
            <p className="text-muted-foreground">
              <T>
                LibraOS Next remembers this for the folder. Change it in the project’s settings.
              </T>
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onHere}>
            <T>Run on this computer</T>
          </Button>
          <Button onClick={onCopy}>
            <T>Copy to Cloud</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
