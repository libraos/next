import type { AgentdWorkspaceError, AgentdWorkspaceMachine } from "@t3tools/contracts/agentd";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ACCOUNT_SECRET_NAME, parseStoredAccount } from "../../gateway/deviceSignIn.ts";
import * as LibraosGateway from "../../gateway/LibraosGateway.ts";
import * as AgentdWorkspaceSessions from "../AgentdWorkspaceSessions.ts";
import { accountIdOf } from "../WorkspacePeerLink.ts";

export class FolderSyncLinkError extends Schema.TaggedError<FolderSyncLinkError>()(
  "FolderSyncLinkError",
  {
    /** `gone`: removed, or not connected here by the account signed in now. */
    reason: Schema.Literals(["gone", "unreachable", "failed"]),
    /** For the person to read. */
    message: Schema.String,
  },
) {}

/** Whose workspaces a folder may go to, and the way to one. */
export class FolderSyncAccess extends Context.Service<
  FolderSyncAccess,
  {
    /** The LibraOS account signed in here now; null when there is none, or it can't be read. */
    readonly account: Effect.Effect<string | null>;
    /** Waits for each sign-in and sign-out. */
    readonly accountChanges: Effect.Effect<Effect.Effect<void>, never, Scope.Scope>;
    /** Makes sure of this server's link to a workspace of that account, and names what it is to. */
    readonly link: (workspace: string) => Effect.Effect<string, FolderSyncLinkError>;
  }
>()("t3/agentd/folderSync/FolderSyncAccess") {}

const linkError = ({ code, message }: AgentdWorkspaceError) =>
  new FolderSyncLinkError({
    reason:
      code === "not_found" || code === "sign_in_needed"
        ? "gone"
        : code === "unreachable" || code === "not_running"
          ? "unreachable"
          : "failed",
    message,
  });

const environmentOf = (machine: AgentdWorkspaceMachine) =>
  machine.kind === "linked"
    ? Effect.succeed(machine.environmentId)
    : Effect.fail(
        machine.kind === "error"
          ? linkError(machine.error)
          : new FolderSyncLinkError({
              reason: "failed",
              message: "The workspace could not be linked. Try again.",
            }),
      );

/** Only this server asks here, for folders the person copied from this computer. */
const OWN_SESSION = "folder-sync";

export const layer = Layer.effect(
  FolderSyncAccess,
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const gateway = yield* LibraosGateway.LibraosGateway;
    const sessions = yield* AgentdWorkspaceSessions.AgentdWorkspaceSessions;
    return FolderSyncAccess.of({
      account: secrets.get(ACCOUNT_SECRET_NAME).pipe(
        Effect.map((raw) => {
          const account = Option.isNone(raw)
            ? null
            : parseStoredAccount(new TextDecoder().decode(raw.value));
          return account?.tenantId && account.email !== ""
            ? accountIdOf({ tenantId: account.tenantId, email: account.email })
            : null;
        }),
        Effect.orElseSucceed(() => null),
      ),
      accountChanges: gateway.subscribeAccountChanges.pipe(
        Effect.map((changes) => PubSub.take(changes).pipe(Effect.asVoid)),
      ),
      link: Effect.fn("FolderSyncAccess.link")((workspace) =>
        sessions
          .machine({ name: workspace, action: "link" }, OWN_SESSION)
          .pipe(Effect.flatMap(environmentOf)),
      ),
    });
  }),
);
