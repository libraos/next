import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthDiagnosticsReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { agentdEnvironment } from "../../state/agentd";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * The computer's local self-check on its LibraOS Engine screen, as on the desktop's Diagnostics
 * page: off until turned on, absent with DO_NOT_TRACK there, and a report leaves the computer
 * only on Send, with the exact text shown first.
 */
export function EngineSelfcheck({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthDiagnosticsReadScope);
  const enabled = useEnvironmentServerConfig(environmentId)?.settings.agentdSelfcheck ?? false;
  const canToggle = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const canSend = useAtomValue(agentdEnvironment.selfcheckSend.permissionAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "self-check setting",
  });
  const send = useAtomCommand(agentdEnvironment.selfcheckSend, { reportFailure: false });
  const query = useEnvironmentQuery(
    readDenied ? null : agentdEnvironment.selfcheck({ environmentId, input: {} }),
  );
  const [showReport, setShowReport] = useState(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const data = query.data;
  if (readDenied || data?.state === "doNotTrack") return null;

  const toggle = (value: boolean) => {
    setShowReport(false);
    setOutcome(null);
    void updateSettings({ environmentId, input: { patch: { agentdSelfcheck: value } } }).then(() =>
      query.refresh(),
    );
  };

  const sendReport = async (report: string) => {
    if (sending) return;
    setSending(true);
    setOutcome(null);
    const result = await send({ environmentId, input: { report } });
    setSending(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      setOutcome({
        ok: false,
        text: failure instanceof Error ? failure.message : gt`The report was not sent`,
      });
      return;
    }
    setShowReport(false);
    setOutcome({ ok: true, text: gt`Report sent. Thank you.` });
    query.refresh();
  };

  const on = data?.state === "on";
  const problems = on ? data.problems : [];
  const report = on ? data.report : null;
  const left = data?.reportsLeftToday ?? 0;
  const canReview = report !== null && problems.length > 0;

  return (
    <ListSection
      title={gt`Recurring problems`}
      footer={gt`Groups the errors in the app's logs and LibraOS Engine's records on this computer, with names, paths and tokens removed. Nothing leaves the computer unless you review a report and tap Send.`}
    >
      <ListToggleRow
        label={gt`Check for recurring problems`}
        value={enabled}
        disabled={!canToggle}
        onValueChange={toggle}
      />
      {enabled && query.error !== null ? (
        <Text
          selectable
          className="border-t border-border-subtle p-4 text-sm text-danger-foreground"
        >
          {query.error}
        </Text>
      ) : null}
      {enabled && !on && query.isPending ? (
        <View className="items-center border-t border-border-subtle py-4">
          <AppActivityIndicator />
        </View>
      ) : null}
      {on && problems.length === 0 ? (
        <Text className="border-t border-border-subtle p-4 text-base text-foreground-muted">
          <T>No recurring problems in the last seven days.</T>
        </Text>
      ) : null}
      {problems.map((problem) => (
        <View key={problem.fingerprint} className="border-t border-border-subtle">
          <ListRowLayout
            label={problem.title}
            description={`${problem.kind} · ${problem.fingerprint} · ${gt`${{ count: problem.count }}×`}`}
          />
        </View>
      ))}
      {on ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            icon="arrow.clockwise"
            label={gt`Check again`}
            disabled={query.isPending}
            onPress={() => query.refresh()}
          />
        </View>
      ) : null}
      {canReview ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            icon="doc.text"
            label={showReport ? gt`Hide report` : gt`Review report`}
            onPress={() => setShowReport((v) => !v)}
          />
        </View>
      ) : null}
      {showReport && canReview ? (
        <View className="gap-3 border-t border-border-subtle p-4">
          <Text className="text-sm text-foreground-muted">
            <T>
              This is exactly what Send sends, with this computer's LibraOS account, so the team can
              count the same problem across computers.
            </T>
          </Text>
          <Text selectable className="font-mono text-xs leading-snug text-foreground">
            {report}
          </Text>
        </View>
      ) : null}
      {showReport && canReview ? (
        canSend ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              icon="tray.and.arrow.up"
              label={gt`Send`}
              description={
                left === 0
                  ? gt`This computer has sent its reports for today.`
                  : gt`Reports left today: ${{ left }}`
              }
              disabled={left === 0}
              loading={sending}
              onPress={() => void sendReport(report)}
            />
          </View>
        ) : (
          <Text className="border-t border-border-subtle p-4 text-sm text-foreground-muted">
            <T>This connection cannot send reports from this computer.</T>
          </Text>
        )
      ) : null}
      {outcome !== null ? (
        <Text
          selectable
          accessibilityLiveRegion="polite"
          className={
            outcome.ok
              ? "border-t border-border-subtle p-4 text-sm text-foreground-muted"
              : "border-t border-border-subtle p-4 text-sm text-danger-foreground"
          }
        >
          {outcome.text}
        </Text>
      ) : null}
    </ListSection>
  );
}
