import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AgentdFolderSync, EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { FolderStays } from "./FolderCopyDialog";
import {
  forgetFolder,
  folderProblem,
  keepFolderAnswer,
  useFolderHere,
  useFolderStore,
} from "./folderSync";
import { folderAnswerKey } from "./folderSync.logic";
import { FolderNoticeAction, useFolderNoticeText } from "./FolderSyncLines";

/**
 * A folder of this computer that isn't in Git: whether its new chats run in Cloud, on a copy, and
 * how that copy stands (core#2185). Nothing for a project that Cloud gets through Git.
 */
export function FolderCloudSettings({
  members,
}: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const engine = usePrimaryEnvironmentId();
  const here = members.find((member) => member.environmentId === engine);
  const folder = useFolderHere(
    here === undefined ? null : scopeProjectRef(here.environmentId, here.id),
  );
  const account = useLibraosGateway(engine, engine !== null).data?.account?.email ?? null;
  const answers = useFolderStore((state) => state.answers);
  if (engine === null || here === undefined || here.isScratch) return null;
  // Only the desktop app connects a workspace; another one shows what is there.
  const offered = window.desktopBridge !== undefined && here.repositoryIdentity == null;
  if (account === null || (folder === null && !offered)) return null;
  const inCloud = answers[folderAnswerKey(account, here)] !== "here";
  return (
    <SettingsSection id="project-cloud" title={gt`Cloud`}>
      <SettingsRow
        title={gt`Start new chats in Cloud`}
        description={gt`They work on a copy of this folder in your cloud workspace. What the agent changes is saved back here.`}
        control={
          <Switch
            checked={inCloud}
            aria-label={gt`Start new chats in Cloud`}
            // Without a copy yet, the next message asks first and says what would go.
            onCheckedChange={(checked) =>
              keepFolderAnswer(
                account,
                here,
                checked ? (folder?.copy == null ? null : "copy") : "here",
              )
            }
          />
        }
      />
      {folder === null ? null : (
        <FolderCopyRow
          engine={engine}
          folder={folder}
          onForgotten={() => keepFolderAnswer(account, here, "here")}
        />
      )}
    </SettingsSection>
  );
}

function FolderCopyRow({
  engine,
  folder,
  onForgotten,
}: {
  readonly engine: EnvironmentId;
  readonly folder: AgentdFolderSync;
  readonly onForgotten: () => void;
}) {
  const gt = useGT();
  const noticeText = useFolderNoticeText();
  const allowed = useAtomValue(agentdEnvironment.folderSyncForget.permissionAtom(engine));
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { name, status } = folder;
  const stop = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Stop saving changes to ${{ name }}?\nThe folder here and its copy in Cloud both keep their files. Chats there go on, but what they change no longer comes back.`,
    );
    if (confirmed !== true) return;
    setStopping(true);
    try {
      await forgetFolder(engine, folder.folderId);
      onForgotten();
    } catch (cause) {
      setProblem(folderProblem(cause));
    }
    setStopping(false);
  };
  return (
    <SettingsRow
      title={gt`Copy in your cloud workspace`}
      description={
        problem ??
        noticeText(folder) ??
        (status.state === "syncing"
          ? gt`Changes are on their way.`
          : gt`Changes are saved to this folder after each reply.`)
      }
      control={
        <>
          <FolderNoticeAction engine={engine} folder={folder} />
          <Button
            size="sm"
            variant="outline"
            disabled={!allowed || stopping}
            onClick={() => void stop()}
          >
            <T>Stop saving</T>
          </Button>
        </>
      }
    >
      {folder.stays.length === 0 ? null : (
        <div className="pb-3 text-sm">
          <FolderStays stays={folder.stays} total={folder.staysTotal} />
        </div>
      )}
    </SettingsRow>
  );
}
