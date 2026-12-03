import type { AgentdHostedKnowledgeStatus } from "@t3tools/contracts";
import { msg } from "gt-react-native";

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
      text: resolve(
        msg("Couldn't read the hosted knowledge base from {product}.", { product: PRODUCT }),
      ),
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
        msg(
          "On: {documents, plural, one {{documents} document} other {{documents} documents}}, {size}",
          { documents: status.documents ?? 0, size: status.size ?? "" },
        ),
      ),
      ...(status.url === undefined ? {} : { url: status.url }),
    };
  }
  return { kind: "line", warn: status.connected, text: unavailableText(status, resolve) };
}

function unavailableText(status: AgentdHostedKnowledgeStatus, resolve: MessageResolver): string {
  switch (status.reason) {
    case "notSetUp":
      return resolve(msg("Set up {product} on your computer", { product: PRODUCT }));
    case "eulaNotAccepted":
      return resolve(
        msg(
          "{product}'s End User Agreement is not accepted on your computer. Accept it there by running {command}.",
          { product: PRODUCT, command: "libraos-core init" },
        ),
      );
    case "engineTooOld":
      return resolve(
        msg("This {product} cannot turn it on. Update it on your computer with {command}.", {
          product: PRODUCT,
          command: "libraos-core upgrade",
        }),
      );
    case "runtimeConfigured":
      return resolve(
        msg(
          "A local Runtime is configured, so {product} searches it and uploads nothing to LibraOS.",
          { product: PRODUCT },
        ),
      );
    case "missingScope":
      return resolve(
        msg(
          "Your LibraOS key does not have the {scope} scope. Add it on Console's API keys page.",
          {
            scope: status.scope ?? "knowledge",
          },
        ),
      );
    default:
      return (
        status.message ??
        resolve(msg("{product} could not read the hosted knowledge base.", { product: PRODUCT }))
      );
  }
}
