import type { AgentdHostedKnowledgeStatus } from "@t3tools/contracts/agentdHostedKnowledge";
import { msg, plural, part } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const PRODUCT = "LibraOS Engine";

export type HostedKnowledgeView =
  | { readonly kind: "loading" }
  | {
      readonly kind: "line";
      readonly text: string;
      /** Turned on but not working, or not readable: shown as a warning. */
      readonly warn: boolean;
      /** on: the workspace address it uploads to. */
      readonly url?: string;
    };

/**
 * The hosted knowledge base as LibraOS Engine reports it, read only: the phone shows the state or
 * why it is unavailable. Turning it on or off stays on the computer, where the upload preview of
 * that computer's ledger is shown before anything is sent.
 */
export function deriveHostedKnowledge(
  status: AgentdHostedKnowledgeStatus | "loading" | "error",
  resolve: MessageResolver = m,
): HostedKnowledgeView {
  if (status === "loading") return { kind: "loading" };
  if (status === "error") {
    return {
      kind: "line",
      warn: true,
      text: resolve(msg`Couldn't read the hosted knowledge base from ${{ product: PRODUCT }}.`),
    };
  }
  if (status.state === "off") {
    return {
      kind: "line",
      warn: false,
      text: resolve(msg("Off. Search and ask use only your computer's ledger.")),
    };
  }
  if (status.state === "on") {
    return {
      kind: "line",
      warn: false,
      text: resolve(
        msg`On: ${plural({ documents: status.documents ?? 0 }, { one: part`${{ documents: status.documents ?? 0 }} document`, other: part`${{ documents: status.documents ?? 0 }} documents` })}, ${{ size: status.size ?? "" }}`,
      ),
      ...(status.url === undefined ? {} : { url: status.url }),
    };
  }
  return { kind: "line", warn: status.connected, text: unavailableText(status, resolve) };
}

function unavailableText(status: AgentdHostedKnowledgeStatus, resolve: MessageResolver): string {
  switch (status.reason) {
    case "notSetUp":
      return resolve(msg`Set up ${{ product: PRODUCT }} on your computer`);
    case "eulaNotAccepted":
      return resolve(
        msg`${{ product: PRODUCT }}'s End User Agreement is not accepted on your computer. Accept it there by running ${{ command: "libraos-engine init" }}.`,
      );
    case "engineTooOld":
      return resolve(
        msg`This ${{ product: PRODUCT }} cannot turn it on. Update it on your computer with ${{ command: "libraos-engine upgrade" }}.`,
      );
    case "runtimeConfigured":
      return resolve(
        msg`A local Runtime is configured, so ${{ product: PRODUCT }} searches it and uploads nothing to LibraOS.`,
      );
    case "missingScope":
      return resolve(
        msg`Your LibraOS key does not have the ${{ scope: status.scope ?? "knowledge" }} scope. Add it on Console's API keys page.`,
      );
    default:
      return (
        status.message ??
        resolve(msg`${{ product: PRODUCT }} could not read the hosted knowledge base.`)
      );
  }
}
