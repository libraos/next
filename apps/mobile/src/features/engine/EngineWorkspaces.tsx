import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { workspacePollMs } from "@t3tools/client-runtime/agentd/workspaces";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { agentdEnvironment } from "../../state/agentd";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  deriveWorkspaces,
  workspaceErrorText,
  type PhoneWorkspaceAction,
  type WorkspaceRowView,
} from "./workspaces";

type Busy = { readonly name: string; readonly action: PhoneWorkspaceAction | "open" };

/** Workspaces on the LibraOS Engine screen: state and spending, Open's terminal, Save and Wake. */
export function EngineWorkspaces({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const list = useEnvironmentQuery(
    readDenied ? null : agentdEnvironment.workspaces({ environmentId, input: {} }),
  );
  const canAct = useAtomValue(agentdEnvironment.workspaceAction.permissionAtom(environmentId));
  const canOpenTerminal = useAtomValue(
    agentdEnvironment.workspaceSession.permissionAtom(environmentId),
  );
  const runAction = useAtomCommand(agentdEnvironment.workspaceAction, { reportFailure: false });
  const runSession = useAtomCommand(agentdEnvironment.workspaceSession, { reportFailure: false });
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState<{ readonly name: string; readonly text: string } | null>(null);
  const data = list.data;
  const pollMs = workspacePollMs(data?.state === "listed" ? data.workspaces : [], busy !== null);
  const refresh = list.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the gateway changes a workspace's state and spending on its own; poll Engine's cached view while the screen is open.
  useEffect(() => {
    if (readDenied) return;
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [refresh, pollMs, readDenied]);

  const view = deriveWorkspaces(
    {
      readDenied,
      list: data !== null ? data : list.failure === null ? "loading" : "error",
      canAct,
      canOpenTerminal,
      locale,
    },
    resolve,
  );
  const unfinished = gt`LibraOS Engine didn’t finish the command.`;

  async function act(name: string, action: PhoneWorkspaceAction) {
    if (busy !== null) return;
    setBusy({ name, action });
    setError(null);
    const result = await runAction({ environmentId, input: { name, action } });
    setBusy(null);
    if (!AsyncResult.isSuccess(result)) setError({ name, text: unfinished });
    else if (result.value.kind === "error")
      setError({ name, text: workspaceErrorText(result.value.error, resolve) });
    refresh();
  }

  async function open(name: string) {
    if (busy !== null) return;
    setBusy({ name, action: "open" });
    setError(null);
    const result = await runSession({
      environmentId,
      input: { name, kind: "terminal", open: true },
    });
    setBusy(null);
    if (!AsyncResult.isSuccess(result)) {
      setError({ name, text: unfinished });
      return;
    }
    const session = result.value;
    if (session.kind === "terminal")
      navigation.navigate("ThreadTerminal", {
        environmentId,
        threadId: session.threadId,
        terminalId: session.terminalId,
        workspace: name,
        cwd: session.cwd,
      });
    else if (session.kind === "error")
      setError({ name, text: workspaceErrorText(session.error, resolve) });
  }

  function save(name: string) {
    Dialog.confirm({
      title: gt`Save the workspace ${{ name }}?`,
      message: gt`Stops the machine and keeps its disk. Wake it to go on.`,
      confirmText: gt({ context: "verb: save a cloud workspace, keeping its disk" })`Save`,
      onConfirm: () => void act(name, "stop"),
    });
  }

  return (
    <ListSection
      title={gt`Workspaces`}
      footer={view.kind === "list" && view.footer !== null ? view.footer : undefined}
    >
      {view.kind === "loading" ? (
        <View className="items-center py-4">
          <AppActivityIndicator />
        </View>
      ) : view.kind === "message" ? (
        <Text
          selectable
          accessibilityLiveRegion="polite"
          testID="engine-workspaces-message"
          className={
            view.warn
              ? "p-4 text-base text-danger-foreground"
              : "p-4 text-base text-foreground-muted"
          }
        >
          {view.message}
        </Text>
      ) : (
        view.rows.map((row) => (
          <WorkspaceRow
            key={row.name}
            row={row}
            busy={busy?.name === row.name ? busy.action : null}
            disabled={busy !== null}
            error={error?.name === row.name ? error.text : null}
            onOpen={() => void open(row.name)}
            onWake={() => void act(row.name, "wake")}
            onSave={() => save(row.name)}
          />
        ))
      )}
    </ListSection>
  );
}

function WorkspaceRow(props: {
  readonly row: WorkspaceRowView;
  readonly busy: Busy["action"] | null;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onOpen: () => void;
  readonly onWake: () => void;
  readonly onSave: () => void;
}) {
  const { row } = props;
  const gt = useGT();
  return (
    <View testID={`engine-workspace-${row.name}`}>
      <ListRowLayout
        label={row.name}
        description={row.repo === null ? row.state : `${row.state} · ${row.repo}`}
      />
      <View className="gap-1 px-4 pb-3">
        {row.spend === null ? null : (
          <Text
            selectable
            className={
              row.spendWarn ? "text-sm text-warning-foreground" : "text-sm text-foreground-muted"
            }
          >
            {row.spend}
          </Text>
        )}
        {row.problem === null ? null : (
          <Text selectable className="text-sm text-danger-foreground">
            {row.problem}
          </Text>
        )}
        {row.note === null ? null : (
          <Text selectable className="text-sm text-foreground-muted">
            {row.note}
          </Text>
        )}
        {props.error === null ? null : (
          <Text selectable accessibilityRole="alert" className="text-sm text-danger-foreground">
            {props.error}
          </Text>
        )}
      </View>
      {row.canOpen ? (
        <ListActionRow
          icon="terminal"
          label={gt({ context: "verb: open a cloud workspace's terminal" })`Open`}
          loading={props.busy === "open"}
          disabled={props.disabled}
          onPress={props.onOpen}
        />
      ) : null}
      {row.actions.includes("wake") ? (
        <ListActionRow
          icon="play.fill"
          label={gt({ context: "verb: start a saved cloud workspace again" })`Wake`}
          loading={props.busy === "wake"}
          disabled={props.disabled}
          onPress={props.onWake}
        />
      ) : null}
      {row.actions.includes("stop") ? (
        <ListActionRow
          icon="tray.and.arrow.down"
          label={gt({ context: "verb: save a cloud workspace, keeping its disk" })`Save`}
          loading={props.busy === "stop"}
          disabled={props.disabled}
          onPress={props.onSave}
        />
      ) : null}
    </View>
  );
}
