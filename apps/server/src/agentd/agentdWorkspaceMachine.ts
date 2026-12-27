import type { AgentdWorkspaceError, AgentdWorkspaces } from "@t3tools/contracts/agentd";
import { CLI_RELEASE_BASE_URL_ENV, cliArchiveChecksumsFor } from "@t3tools/shared/cliRelease";
import {
  buildRemoteLaunchScript,
  buildRemoteRunnerSetupScript,
  buildRemoteStopScript,
  type RemoteT3RunnerOptions,
} from "@t3tools/ssh/tunnel";

import { UNSUPPORTED, type Output } from "./agentdWorkspaces.ts";
import { isExactServiceVersion } from "../cloud/serviceProtocol.ts";
import type { WorkspaceUpdateState } from "./relay/workspaceUpdate.ts";
import type { HeldWorkersKey } from "./WorkspaceModelGateway.ts";

declare const __T3CODE_BUILD_RELEASE_BASE_URL__: string | undefined;
declare const __T3CODE_BUILD_CLI_ARCHIVE_SHA256SUMS__: string | undefined;

/** Where this build's server archives are published and their SHA256SUMS lines, as built. */
const BUILD_RELEASE = {
  releaseBaseUrl:
    typeof __T3CODE_BUILD_RELEASE_BASE_URL__ === "undefined"
      ? ""
      : __T3CODE_BUILD_RELEASE_BASE_URL__,
  sha256Sums:
    typeof __T3CODE_BUILD_CLI_ARCHIVE_SHA256SUMS__ === "undefined"
      ? ""
      : __T3CODE_BUILD_CLI_ARCHIVE_SHA256SUMS__,
};

/**
 * The server archive a workspace installs: this server's own version, checked against the
 * build's pins. As for SSH hosts, a mirror in the environment replaces the source, never the pins.
 */
export function workspaceServerRelease(
  version: string,
  env: NodeJS.ProcessEnv,
  build: { readonly releaseBaseUrl: string; readonly sha256Sums: string } = BUILD_RELEASE,
): RemoteT3RunnerOptions {
  const releaseBaseUrl =
    env[CLI_RELEASE_BASE_URL_ENV]?.trim() || build.releaseBaseUrl.trim() || undefined;
  return {
    archiveVersion: version,
    ...(releaseBaseUrl === undefined ? {} : { releaseBaseUrl }),
    archiveSha256: cliArchiveChecksumsFor(version, build.sha256Sums),
  };
}

/** The workspace's launch record, under `~/.t3/ssh-launch/` beside SSH hosts' own. */
const workspaceStateKey = (name: string) => `libraos-workspace-${name}`;

/**
 * `sh -s` in the workspace's login shell, so the server gets the PATH tasks get there. Each word
 * goes to `workspace exec` as its own argument; `args` are a state key, letters and dashes only.
 */
const loginShell = (args: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  `case "\${SHELL##*/}" in bash|zsh|ksh|fish|nu) exec "$SHELL" -l -c "exec sh -s${args ? ` -- ${args}` : ""}" ;; *) exec sh -l -s${args ? ` -- ${args}` : ""} ;; esac`,
];

// The workspace runs its own LibraOS Engine (its dash and watchdog); the server uses that one, not
// the copy the archive carries, so tasks started from it land in the workspace's own ledger.
const INSIDE_ENGINE = `if [ -z "\${AGENTD_BIN:-}" ]; then
  INSIDE_ENGINE="$(command -v libraos-engine 2>/dev/null || true)"
  if [ -n "$INSIDE_ENGINE" ]; then AGENTD_BIN="$INSIDE_ENGINE"; export AGENTD_BIN; fi
fi
`;

const exec = (name: string, command: ReadonlyArray<string>) => [
  "workspace",
  "exec",
  name,
  "--",
  ...command,
];

/** Installs (when needed) and starts the server inside; its last line is `{remotePort, serverKind}`. */
export function launchCommand(name: string, release: RemoteT3RunnerOptions) {
  return {
    args: exec(name, loginShell(workspaceStateKey(name))),
    stdin: INSIDE_ENGINE + buildRemoteLaunchScript(release),
  };
}

const cliOf = (stateKey: string, words: string) =>
  `"$HOME/.t3/ssh-launch/${stateKey}/run-t3.sh" relay workspace ${words} --base-dir "$HOME/.t3"`;

// The CLI the launch left inside, against the server's own home.
const insideCli = (name: string, words: string) => cliOf(workspaceStateKey(name), words);

/** The inside server's environment id and public keys; its last line is that JSON. */
export function identityCommand(name: string, release?: RemoteT3RunnerOptions) {
  const setup =
    release === undefined
      ? "set -eu\n"
      : buildRemoteRunnerSetupScript(workspaceStateKey(name), release);
  return { args: exec(name, loginShell("")), stdin: `${setup}${insideCli(name, "identity")}\n` };
}

/**
 * Hands the inside server its relay host registration. The grant is in the script, which reaches
 * the workspace on stdin, and goes on to the CLI's stdin: never an argument or a file. A plain
 * `sh`, not a login shell, so no profile runs before the script and sees its stdin.
 */
export function adoptCommand(
  name: string,
  grant: { consoleUrl: string; hostId: string; hostToken: string },
) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `set -eu\n${insideCli(name, "adopt")} <<'LIBRAOS_GRANT'\n${JSON.stringify(grant)}\nLIBRAOS_GRANT\n`,
  };
}

/**
 * Hands the inside server a LibraOS Gateway key made for it, as `adoptCommand` hands the grant:
 * on stdin only. Its last line is `{"gateway":"stored"|"kept"}`.
 */
export function gatewayKeyCommand(name: string, handed: { key: string }) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `set -eu\n${insideCli(name, "gateway")} <<'LIBRAOS_KEY'\n${JSON.stringify(handed)}\nLIBRAOS_KEY\n`,
  };
}

/**
 * Tells the inside server its models come from the workspace's own gateway (core#2138), by the
 * key LibraOS Engine inside names for its workers there: no key goes in. `origin`: the gateway
 * Engine says the workspace was opened on, when it says. `givenKeyHints`: the first characters of
 * the keys this computer gave its workers. Its last line is `{"modelGateway":"on","workersKey":…}`.
 */
export function modelGatewayCommand(
  name: string,
  told: { readonly origin: string | null; readonly givenKeyHints?: ReadonlyArray<string> },
) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `set -eu\n${insideCli(name, "model-gateway")} <<'LIBRAOS_MODEL_GATEWAY'\n${JSON.stringify(told)}\nLIBRAOS_MODEL_GATEWAY\n`,
  };
}

/** Whose key the workers inside hold (`HeldWorkersKey`); null when the server didn't take its gateway. */
export function modelGatewayAnswerOf(output: Output): HeldWorkersKey | null {
  const answer = output.code === 0 ? lastJson(output.stdout) : null;
  return answer?.modelGateway === "on" ? heldOf(answer.workersKey) : null;
}

/**
 * One step of binding the inside server's device proof key (cloud#917), on stdin as the key is:
 * `{consoleUrl}` asks for a proof, `{binding}` hands in Console's answer. Its last line is
 * `{binding, proof?}`.
 */
export function proofKeyCommand(
  name: string,
  step: { readonly consoleUrl: string } | { readonly binding: "bound" | "taken" },
) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `set -eu\n${insideCli(name, "proof-key")} <<'LIBRAOS_PROOF_KEY'\n${JSON.stringify(step)}\nLIBRAOS_PROOF_KEY\n`,
  };
}

/** The proof the inside server made for binding its key, or null when it needs none or failed. */
export function bindingProofOf(output: Output): string | null {
  const answer = output.code === 0 ? lastJson(output.stdout) : undefined;
  return answer?.binding === "new" && typeof answer.proof === "string" && answer.proof !== ""
    ? answer.proof
    : null;
}

/** What the inside server did with the key: `stored`, `kept` (the person's own stays), or null. */
export function gatewayKeptOf(output: Output): "stored" | "kept" | null {
  const gateway = output.code === 0 ? lastJson(output.stdout)?.gateway : undefined;
  return gateway === "stored" || gateway === "kept" ? gateway : null;
}

/**
 * LibraOS Engine's own way to give the workers inside a model key (core#2083): `workspace set NAME
 * model-key`, run on this computer, with the key on its stdin only. Engine keeps it in a mode-600
 * file inside and names it for the Claude and Codex workers there, at LibraOS's model API.
 */
export const workersKeyCommand = (name: string, key: string) => ({
  args: ["workspace", "set", name, "model-key", "--json"],
  stdin: `${key}\n`,
});

/** Takes out that file and the settings naming it; a model route of the person's own stays. */
export const workersKeyClearCommand = (name: string) => ({
  args: ["workspace", "set", name, "model-key", "--clear", "--json"],
  stdin: "",
});

/** Engine's file, under the home inside, for a key `model-key` put in: the person's, or an app's. */
export const SET_KEY_FILE = ".config/libraos/model-key";
/** Console's hint is `lk_` and six characters; a shorter one could fit another key too. */
export const KEY_HINT_LENGTH = 9;

/**
 * Whose key that file holds, by the hints of the keys this computer gave: a key the person set
 * later is in the same file. A plain script, for a server inside of any version; the hints are on
 * stdin and the key never leaves. `none` only when the folders were there to look in. Its last
 * line is `{"workersKey":"given"|"other"|"none"|"unknown"}`.
 */
export function workersKeyHeldCommand(name: string, givenKeyHints: ReadonlyArray<string>) {
  const given = givenKeyHints
    .filter((hint) => hint.length >= KEY_HINT_LENGTH && /^[A-Za-z0-9_-]+$/.test(hint))
    .map((hint) => `  ${hint}*) HELD=given ;;\n`)
    .join("");
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `KEY_FILE="\${HOME:-}/${SET_KEY_FILE}"
UNSEEN=0
[ -n "\${HOME:-}" ] && [ -d "$HOME" ] || UNSEEN=1
for DIR in "\${HOME:-}" "\${HOME:-}/.config" "\${KEY_FILE%/*}"; do
  if { [ -e "$DIR" ] || [ -L "$DIR" ]; } && { [ ! -d "$DIR" ] || [ ! -x "$DIR" ]; }; then UNSEEN=1; fi
done
if [ "$UNSEEN" = 1 ]; then HELD=unknown
elif [ ! -e "$KEY_FILE" ] && [ ! -L "$KEY_FILE" ]; then HELD=none
elif KEY="$(cat "$KEY_FILE" 2>/dev/null)"; then case "$KEY" in
${given}  *) HELD=other ;;
esac
else HELD=unknown
fi
printf '{"workersKey":"%s"}\\n' "$HELD"
`,
  };
}

const heldOf = (workersKey: unknown): HeldWorkersKey =>
  workersKey === "given" || workersKey === "other" || workersKey === "none"
    ? workersKey
    : "unknown";

export const workersKeyHeldOf = (output: Output): HeldWorkersKey =>
  output.code === 0 ? heldOf(lastJson(output.stdout)?.workersKey) : "unknown";

/** Whether the workers inside have a model: a usable key file, or a Claude or Codex sign-in. */
export const workersModelCommand = (name: string) => ({
  args: ["workspace", "check", name, "model-key", "--json"],
  stdin: "",
});

/** A one-time pairing code and a link that carries the relay route; its last line is that JSON. */
export function pairingCommand(name: string) {
  return { args: exec(name, loginShell("")), stdin: `set -eu\n${insideCli(name, "pair")}\n` };
}

/** A new environment id and keys for the stopped server inside, when its own are another's. */
export function renewCommand(name: string) {
  return { args: exec(name, loginShell("")), stdin: `set -eu\n${insideCli(name, "renew")}\n` };
}

export const renewedOf = (output: Output) =>
  output.code === 0 && lastJson(output.stdout)?.renewed === true;

/** Removes the inside server's relay registration and its host token. */
export function forgetCommand(name: string) {
  return { args: exec(name, loginShell("")), stdin: `set -eu\n${insideCli(name, "forget")}\n` };
}

/** Stops the server this computer started inside; one another launcher started is left. */
export function stopCommand(name: string) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: buildRemoteStopScript(workspaceStateKey(name), null),
  };
}

/**
 * Stops the server inside when it is older than `release` and no chat runs there: the version is
 * installed first, and its CLI asks right before the stop, in the same script (core#2177). A
 * server that stays keeps its own CLI: this version's can't open a database that server uses.
 */
export function stopForUpdateCommand(name: string, release: RemoteT3RunnerOptions) {
  const key = `libraos-update-${name}`;
  return {
    args: exec(name, loginShell("")),
    stdin: `${buildRemoteRunnerSetupScript(key, release)}if [ "$(cat "$HOME/.t3/ssh-launch/${workspaceStateKey(name)}/managed" 2>/dev/null || true)" != "managed" ]; then
  printf '{"update":"unknown"}\\n'
  exit 0
fi
UPDATE_STATE="$(${cliOf(key, "update-state")} </dev/null)"
printf '%s\\n' "$UPDATE_STATE"
case "$UPDATE_STATE" in *'"update":"ready"'*) ;; *) exit 0 ;; esac
${buildRemoteStopScript(workspaceStateKey(name), null)}`,
  };
}

/** The server version installed inside last, for when this app's own can't be. */
export function installedCommand(name: string) {
  return {
    args: exec(name, ["sh", "-s"]),
    stdin: `cd "$HOME/.t3/runtime/versions" 2>/dev/null || exit 0
for VERSION in $(ls -1t); do
  if [ "$(cat "$VERSION/.install-complete" 2>/dev/null || true)" = "$VERSION" ]; then
    printf '{"installed":"%s"}\\n' "$VERSION"
    exit 0
  fi
done
`,
  };
}

export function installedOf(output: Output): RemoteT3RunnerOptions | null {
  const version = output.code === 0 ? lastJson(output.stdout)?.installed : undefined;
  return typeof version === "string" && isExactServiceVersion(version)
    ? installedRelease(version)
    : null;
}

/** A version that is inside already, so it names no source to download it from. */
export const installedRelease = (version: string): RemoteT3RunnerOptions => ({
  archiveVersion: version,
  releaseBaseUrl: "",
});

/** The new server is still upgrading its database: another launch now would end it midway. */
export const stillUpgrading = (output: Output) =>
  output.code === null || /still upgrading its database/.test(output.stderr);

/**
 * What the server inside said before the stop: `ready`, with the version it is, and then it was
 * told to stop; null when it couldn't be asked, and nothing was stopped.
 */
export function updateStateOf(output: Output): WorkspaceUpdateState | null {
  for (const line of output.stdout.split("\n")) {
    const said = lastJson(line);
    if (said?.update === "busy" || said?.update === "current" || said?.update === "unknown")
      return { update: said.update };
    if (said?.update === "ready" && typeof said.from === "string")
      return { update: "ready", from: said.from };
  }
  return null;
}

function lastJson(stdout: string): Record<string, unknown> | null {
  for (const line of stdout.split("\n").toReversed()) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      continue;
    }
  }
  return null;
}

export function launchedPortOf(output: Output): number | null {
  const port = output.code === 0 ? lastJson(output.stdout)?.remotePort : undefined;
  return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65_535
    ? port
    : null;
}

export interface InsideIdentity {
  readonly environmentId: string;
  readonly environmentKey: string;
  readonly hostKey: string;
  /** The inside server is already a LibraOS relay host. */
  readonly relay: boolean;
  /** The relay host it is, when it is one. */
  readonly hostId: string | null;
  readonly relayUrl: string | null;
  /** Its LibraOS Gateway key: none, one handed in, or the person's own; null from an older server. */
  readonly gateway: "none" | "handed" | "own" | null;
}

export function identityOf(output: Output): InsideIdentity | null {
  const read = output.code === 0 ? lastJson(output.stdout) : null;
  if (read === null) return null;
  const { environmentId, environmentKey, hostKey, relay, hostId, relayUrl, gateway } = read;
  return typeof environmentId === "string" &&
    environmentId !== "" &&
    typeof environmentKey === "string" &&
    environmentKey !== "" &&
    typeof hostKey === "string" &&
    hostKey !== ""
    ? {
        environmentId,
        environmentKey,
        hostKey,
        relay: relay === true,
        hostId: typeof hostId === "string" && hostId !== "" ? hostId : null,
        relayUrl: typeof relayUrl === "string" && URL.canParse(relayUrl) ? relayUrl : null,
        gateway: gateway === "none" || gateway === "handed" || gateway === "own" ? gateway : null,
      }
    : null;
}

export const adoptedOf = (output: Output) =>
  output.code === 0 && lastJson(output.stdout)?.adopted === true;

/** The pairing link through the relay; null when the inside server has no relay route yet. */
export function pairingUrlOf(output: Output): string | null {
  const read = output.code === 0 ? lastJson(output.stdout) : null;
  const url = read?.pairingUrl;
  return typeof url === "string" && url.length <= 4096 && URL.canParse(url) ? url : null;
}

export const stoppedOf = (output: Output) =>
  output.code === 0 && lastJson(output.stdout)?.stopped === true;

const fault = (code: AgentdWorkspaceError["code"], message: string): AgentdWorkspaceError => ({
  code,
  message,
});

export const engineMissing = (): AgentdWorkspaceError =>
  fault(
    "engine_missing",
    "LibraOS Engine isn’t installed on this computer, or LibraOS Next can’t find it. Install LibraOS Engine, then connect again.",
  );

const notRunning = (name: string, state?: string) =>
  fault(
    "not_running",
    `Workspace ${name} is ${state === undefined ? "not running" : `${state}, not running`}. Wake it, then connect again.`,
  );

/** Before anything runs inside: the workspace must be known here and running. */
export function workspaceNotReady(
  name: string,
  listed: AgentdWorkspaces,
): AgentdWorkspaceError | null {
  if (listed.state !== "listed") return null;
  const workspace = listed.workspaces.find((entry) => entry.name === name);
  if (workspace === undefined)
    return fault(
      "not_found",
      `LibraOS Engine on this computer has no workspace named ${name}. Refresh the workspaces, then connect again.`,
    );
  return workspace.state === "running" ? null : notRunning(name, workspace.state);
}

// Engine's own failure line for `workspace exec`, as it prints it without --json.
const ENGINE_LINE = /^workspace exec: (.+)$/m;

/**
 * Classify a failed `workspace exec` without echoing output that may contain credentials.
 */
export function execFailureOf(
  name: string,
  stage: "launch" | "pairing" | "relay" | "stop",
  output: Output,
): AgentdWorkspaceError {
  const text = `${output.stderr}\n${output.stdout}`;
  if (output.code === null)
    return fault(
      "failed",
      `LibraOS Engine didn’t finish in time in workspace ${name}. Connect again; if it fails again, stop and wake the workspace.`,
    );
  if (UNSUPPORTED.test(text))
    return fault(
      "engine_older",
      "This LibraOS Engine can’t run commands in a workspace. Update LibraOS Engine, then connect again.",
    );
  if (/Checksum mismatch for /.test(text))
    return fault(
      "archive_mismatch",
      `The LibraOS Next server workspace ${name} downloaded isn’t the one this app was built with, so it wasn’t installed. Update LibraOS Next (or fix the release mirror ${CLI_RELEASE_BASE_URL_ENV} names), then connect again.`,
    );
  const engine = ENGINE_LINE.exec(output.stderr)?.[1]?.trim();
  if (engine !== undefined) {
    if (/\bnot running\b|never wakes it|first start has not finished/.test(engine))
      return notRunning(name);
    if (/is unknown on this Engine root/.test(engine))
      return fault(
        "not_found",
        `LibraOS Engine on this computer has no workspace named ${name}. Refresh the workspaces, then connect again.`,
      );
    return fault(
      "unreachable",
      `LibraOS Engine couldn’t reach workspace ${name}. Connect again in a minute; if it fails again, stop and wake the workspace.`,
    );
  }
  if (/has no (?:LibraOS Next|t3) release source/.test(text))
    return fault(
      "failed",
      `This LibraOS Next build has no server release to install in workspace ${name}. Use a released LibraOS Next, or set ${CLI_RELEASE_BASE_URL_ENV} to a release mirror and restart LibraOS Next, then connect again.`,
    );
  if (/Could not download (?:LibraOS Next|t3) |needs curl or wget|t3-archive-needed:/.test(text))
    return fault(
      "failed",
      `Workspace ${name} couldn’t download the LibraOS Next server. Check that the workspace can reach the internet, then connect again.`,
    );
  if (stage === "stop")
    return fault(
      "failed",
      `The LibraOS Next server in workspace ${name} may still be running. Disconnect again to stop it.`,
    );
  if (stage === "relay")
    return fault(
      "failed",
      `The LibraOS Next server in workspace ${name} couldn’t turn on remote access. Connect again.`,
    );
  if (stage === "pairing")
    return fault(
      "failed",
      `The LibraOS Next server in workspace ${name} didn’t give a pairing code. Connect again.`,
    );
  return fault(
    "failed",
    `The LibraOS Next server in workspace ${name} didn’t start. Connect again; if it fails again, read ~/.t3/ssh-launch/${workspaceStateKey(name)}/server.log in the workspace’s Terminal.`,
  );
}
