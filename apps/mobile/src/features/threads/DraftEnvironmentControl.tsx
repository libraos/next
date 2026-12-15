import { useGT } from "gt-react-native";
import type { EnvironmentMachineKind } from "@t3tools/contracts";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";

import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";

/** The new thread's one machine choice: a chip beside the composer naming where it will run. */
export function DraftEnvironmentControl(props: {
  readonly label: string;
  readonly connectionState: EnvironmentConnectionPhase;
  readonly machineKind: EnvironmentMachineKind;
  readonly disabled: boolean;
  readonly onChooseEnvironment: () => void;
}) {
  const gt = useGT();
  const disconnected = props.connectionState !== "connected";
  return (
    <ComposerInlineControl
      accessibilityLabel={
        disconnected
          ? gt`Choose environment, ${{ label: props.label }}, Offline`
          : gt`Choose environment, ${{ label: props.label }}, Connected`
      }
      chevronDirection="right"
      disabled={props.disabled}
      renderIcon={(size) => (
        <EnvironmentMachineSymbol
          kind={props.machineKind}
          size={size}
          tintColorClassName="accent-icon-muted"
        />
      )}
      label={props.label}
      maxWidth="100%"
      onPress={props.onChooseEnvironment}
      suffix={disconnected ? <ConnectionStatusDot state="error" pulse={false} size={6} /> : null}
    />
  );
}
