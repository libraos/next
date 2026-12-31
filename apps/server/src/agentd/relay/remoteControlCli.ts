import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Command from "effect/cli/Command";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { authLocationFlags, resolveCliAuthConfig } from "../../cli/config.ts";
import { getOrCreateEnvironmentKeyPairFromSecretStore } from "../../cloud/environmentKeys.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import type { DeviceCode } from "../../gateway/deviceSignIn.ts";
import { resolveConsoleOrigin } from "../../gateway/consoleOrigin.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import {
  type RemoteControlOutcome,
  remoteControlOff,
  remoteControlOn,
  remoteControlStatus,
} from "./remoteControl.ts";

export const formatSignInCode = (code: DeviceCode) => {
  const minutes = Math.max(1, Math.round(code.expiresInSeconds / 60));
  return [
    "Sign in to LibraOS to turn on remote access. Open on any device:",
    `  ${code.verificationUriComplete}`,
    `Check that the page shows ${code.userCode}, then approve.`,
    `Waiting for approval. The code expires in ${String(minutes)} min. Ctrl+C cancels.`,
    "",
  ].join("\n");
};

const formatOutcome = (outcome: RemoteControlOutcome) => {
  switch (outcome.kind) {
    case "alreadyOn":
      return "Remote access through LibraOS is already on.";
    case "turnedOn":
      return "Remote access through LibraOS is on again. A running server connects within a few seconds.";
    case "signedIn":
      return `Signed in${outcome.email ? ` as ${outcome.email}` : ""}. Remote access through LibraOS is on; a running server connects within a few seconds.`;
    case "otherRelay":
      return `This computer uses the relay at ${outcome.relayUrl}, set up with \`libraos relay connect\`. Disconnect it with \`libraos relay disconnect\` to use LibraOS instead.`;
    case "alreadyOff":
      return "Remote access through LibraOS is already off.";
    case "turnedOff":
      return "Remote access through LibraOS is off. Phones reach this computer only on its network. Turn it on again with `libraos remote-control on`; no sign-in is needed.";
  }
};

const connectionText = (relay: NonNullable<RelayHostStatus["relay"]>) =>
  relay.off
    ? "off"
    : relay.online
      ? "connected"
      : relay.notAllowed
        ? "not allowed: remote access isn't included in your LibraOS plan"
        : relay.removed
          ? "LibraOS no longer has this computer; run `libraos remote-control on` to sign it in again"
          : "not connected (is the server running?)";

export const formatStatus = (input: {
  readonly status: RelayHostStatus;
  readonly account: { readonly email: string } | null;
}) => {
  const { relay, devices } = input.status;
  // A sign-in from `libraos remote-control on` registers the computer but keeps no account here.
  const account = input.account?.email
    ? input.account.email
    : relay?.libraos && !relay.removed
      ? "this computer is registered with LibraOS"
      : "not signed in";
  if (relay === null) {
    return [
      "Remote access: off",
      `LibraOS account: ${account}`,
      "Turn it on with `libraos remote-control on`.",
      "",
    ].join("\n");
  }
  return [
    `Remote access: ${relay.off ? "off" : "on"}${relay.libraos ? " (through LibraOS)" : ` (relay ${relay.relayUrl})`}`,
    `Connection: ${connectionText(relay)}`,
    `LibraOS account: ${account}`,
    `Phones that reach it through the relay: ${String(devices.length)}`,
    "On a phone, sign in to the same LibraOS account in the LibraOS app, or pair one with `libraos pair`.",
    "",
  ].join("\n");
};

const actionArgument = Argument.Literals("action", ["on", "off", "status"] as const).pipe(
  Argument.withDescription("on (the default), off, or status."),
  Argument.withDefault("on" as const),
);

/**
 * `libraos remote-control [on|off|status]`: the composer's /remote-control for a terminal. Works
 * from the data directory, so a computer without the desktop app, or with its server stopped,
 * can turn it on.
 */
export const remoteControlCommand = Command.make("remote-control", {
  ...authLocationFlags,
  action: actionArgument,
}).pipe(
  Command.withDescription(
    "Reach this computer from your phone and the web through LibraOS: on (signs in with a code approved in a browser when needed), off, or status. The same switch as Settings → Phone.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      const stateDir = config.stateDir;
      const run = Effect.gen(function* () {
        if (flags.action === "status") {
          return formatStatus(yield* remoteControlStatus(stateDir));
        }
        if (flags.action === "off") return `${formatOutcome(yield* remoteControlOff(stateDir))}\n`;
        const resolved = resolveConsoleOrigin(process.env);
        if ("refused" in resolved) {
          return yield* new CliError.UserError({
            cause: resolved.refused,
            userMessage: resolved.refused,
          });
        }
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const keys = yield* getOrCreateEnvironmentKeyPairFromSecretStore(secrets);
        const outcome = yield* remoteControlOn({
          stateDir,
          consoleUrl: resolved.origin,
          deviceName: yield* HostProcess.Hostname,
          environmentId: yield* identity.getEnvironmentId,
          environmentKey: keys.publicKey,
          showCode: (code) => Console.log(formatSignInCode(code)),
        });
        return `${formatOutcome(outcome)}\n`;
      });
      const config$ = ServerConfig.layer(config);
      const secrets = ServerSecretStore.layer.pipe(Layer.provide(config$));
      const output = yield* run.pipe(
        Effect.catchTags({
          RemoteControlError: (error) =>
            Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
        }),
        Effect.provide(
          Layer.mergeAll(
            config$,
            secrets,
            ServerEnvironment.layerIdentity.pipe(Layer.provide(config$)),
            ManagedPolicy.layer,
            FetchHttpClient.layer,
            Layer.succeed(References.MinimumLogLevel, "Error"),
          ),
        ),
      );
      yield* Console.log(output);
    }),
  ),
);
