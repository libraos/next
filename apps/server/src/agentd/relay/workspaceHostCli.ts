import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Command from "effect/cli/Command";
import * as CliError from "effect/cli/CliError";

import packageJson from "../../../package.json" with { type: "json" };
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import {
  authLocationFlags,
  type CliAuthLocationFlags,
  resolveCliAuthConfig,
} from "../../cli/config.ts";
import {
  getOrCreateEnvironmentKeyPairFromSecretStore,
  removeEnvironmentKeyPairFromSecretStore,
} from "../../cloud/environmentKeys.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { bindingProof, recordBinding } from "../../gateway/deviceProofKey.ts";
import { insideGateway, keepHandedGatewayKey } from "../../gateway/handedGatewayKey.ts";
import { keepWorkspaceModelGateway } from "../WorkspaceModelGateway.ts";
import { forgetLibraosRelay } from "./libraosRelay.ts";
import {
  adoptWorkspaceHost,
  renewWorkspaceIdentity,
  workspaceHostIdentity,
  workspacePairingUrl,
} from "./workspaceHost.ts";
import { workspaceUpdateState } from "./workspaceUpdate.ts";

// `libraos relay workspace …`: what the computer that runs LibraOS Engine has run inside a cloud
// workspace, through `workspace exec`, to make the workspace's server its own relay host and give
// it LibraOS models. Each prints one JSON line. The host token reaches `adopt`, and the Gateway key
// `gateway`, on stdin only.

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const printJson = (value: unknown) => Console.log(encodeJson(value));

const run = Effect.fn("WorkspaceHostCli.run")(function* <A, E, R>(
  flags: CliAuthLocationFlags,
  effect: (stateDir: string) => Effect.Effect<A, E, R>,
) {
  const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
    quietLogs: true,
  });
  const config$ = ServerConfig.layer(config);
  return yield* effect(config.stateDir).pipe(
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provideMerge(config$),
        Layer.provideMerge(Layer.succeed(References.MinimumLogLevel, "Error")),
      ),
    ),
  );
});

const userError = (error: { readonly message: string }) =>
  new CliError.UserError({ cause: error, userMessage: error.message });

const identityCommand = Command.make("identity", authLocationFlags).pipe(
  Command.withDescription(
    "Print this server's environment id and public keys, for registering it as a relay host.",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
        const keys = yield* getOrCreateEnvironmentKeyPairFromSecretStore(secrets);
        const answer = yield* workspaceHostIdentity({
          stateDir,
          environmentId: yield* identity.getEnvironmentId,
          environmentKey: keys.publicKey,
        });
        yield* printJson({ ...answer, gateway: yield* insideGateway(stateDir) });
      }),
    ),
  ),
);

const renewCommand = Command.make("renew", authLocationFlags).pipe(
  Command.withDescription(
    "Give this stopped server a new environment id and keys, when its own are another computer's.",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const config = yield* ServerConfig.ServerConfig;
        yield* forgetLibraosRelay(stateDir).pipe(Effect.mapError(userError));
        yield* renewWorkspaceIdentity({
          stateDir,
          environmentIdPath: config.environmentIdPath,
          newEnvironmentId: yield* SecureRandom.SecureRandom.pipe(
            Effect.flatMap((random) => random.uuidV4()),
          ),
          removeEnvironmentKey: removeEnvironmentKeyPairFromSecretStore(secrets),
        }).pipe(Effect.mapError(userError));
        yield* printJson({ renewed: true });
      }),
    ),
  ),
);

const adoptCommand = Command.make("adopt", authLocationFlags).pipe(
  Command.withDescription(
    "Keep the relay registration given as JSON on stdin ({consoleUrl, hostId, hostToken}).",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const grant = yield* Stdio.Stdio.pipe(
          Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
        );
        const adopted = yield* adoptWorkspaceHost({ stateDir, grant }).pipe(
          Effect.mapError(userError),
        );
        yield* printJson({ adopted: true, hostId: adopted.hostId });
      }),
    ),
  ),
);

const gatewayCommand = Command.make("gateway", authLocationFlags).pipe(
  Command.withDescription(
    "Keep the LibraOS Gateway key given as JSON on stdin ({key}), unless one of the person's is connected.",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const raw = yield* Stdio.Stdio.pipe(
          Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
        );
        const gateway = yield* keepHandedGatewayKey({ stateDir, raw }).pipe(
          Effect.mapError(userError),
        );
        yield* printJson({ gateway });
      }),
    ),
  ),
);

const modelGatewayCommand = Command.make("model-gateway", authLocationFlags).pipe(
  Command.withDescription(
    "Take the models from the workspace's own gateway, by the key LibraOS Engine here names for its workers; stdin {origin, givenKeyHints?}.",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const raw = yield* Stdio.Stdio.pipe(
          Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
        );
        const workersKey = yield* keepWorkspaceModelGateway({ stateDir, raw }).pipe(
          Effect.mapError(userError),
        );
        yield* printJson({ modelGateway: "on", workersKey });
      }),
    ),
  ),
);

const ProofKeyStep = Schema.Union([
  Schema.Struct({ consoleUrl: Schema.String }),
  Schema.Struct({ binding: Schema.Literals(["bound", "taken"]) }),
]);
const decodeProofKeyStep = Schema.decodeUnknownEffect(Schema.fromJsonString(ProofKeyStep));

// The workspace's own sign-in stays on the computer that connected it, so binding the key this
// server keeps takes two steps there: a proof made here, and Console's answer kept here.
const proofKeyCommand = Command.make("proof-key", authLocationFlags).pipe(
  Command.withDescription(
    "Given {consoleUrl} on stdin, print a proof for binding this server's device proof key; given {binding}, keep Console's answer.",
  ),
  Command.withHandler((flags) =>
    run(flags, () =>
      Effect.gen(function* () {
        const raw = yield* Stdio.Stdio.pipe(
          Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
        );
        const step = yield* decodeProofKeyStep(raw.trim()).pipe(
          Effect.mapError(() =>
            userError({ message: "The proof key step on stdin is unreadable." }),
          ),
        );
        if ("binding" in step) {
          yield* recordBinding(step.binding);
          return yield* printJson({ binding: step.binding });
        }
        // Each key handed in is a sign-in's, which may not be the one the key was bound to.
        yield* printJson(
          yield* bindingProof({ consoleUrl: step.consoleUrl, fresh: false, again: true }),
        );
      }),
    ),
  ),
);

const pairCommand = Command.make("pair", authLocationFlags).pipe(
  Command.withDescription(
    "Mint a one-time pairing code and a link that carries this host's relay route.",
  ),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const issued = yield* auth.createPairingLink({
          subject: "one-time-token",
          label: "LibraOS Next",
        });
        const paired = yield* workspacePairingUrl({
          stateDir,
          credential: issued.credential,
          expiresAt: DateTime.toEpochMillis(issued.expiresAt),
          now: yield* Clock.currentTimeMillis,
          pairingLinkId: issued.id,
        });
        yield* printJson({ credential: issued.credential, ...paired });
      }),
    ),
  ),
);

const forgetCommand = Command.make("forget", authLocationFlags).pipe(
  Command.withDescription("Remove the LibraOS relay registration and its host token."),
  Command.withHandler((flags) =>
    run(flags, (stateDir) =>
      forgetLibraosRelay(stateDir).pipe(
        Effect.mapError(userError),
        Effect.andThen(printJson({ forgotten: true })),
      ),
    ),
  ),
);

const updateStateCommand = Command.make("update-state", authLocationFlags).pipe(
  Command.withDescription(
    "Say whether the running server is older than this version and idle, so it can be replaced.",
  ),
  Command.withHandler(
    Effect.fn("WorkspaceHostCli.updateState")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
      });
      yield* printJson(yield* workspaceUpdateState({ ...config, version: packageJson.version }));
    }),
  ),
);

export const workspaceHostCommand = Command.make("workspace").pipe(
  // The app runs these inside a workspace; nobody types them.
  Command.unlisted,
  Command.withDescription(
    "Make a cloud workspace's server its own relay host; run inside the workspace by LibraOS Next.",
  ),
  Command.withSubcommands([
    identityCommand,
    renewCommand,
    adoptCommand,
    gatewayCommand,
    modelGatewayCommand,
    proofKeyCommand,
    pairCommand,
    updateStateCommand,
    forgetCommand,
  ]),
);
