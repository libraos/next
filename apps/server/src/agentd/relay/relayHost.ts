// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date, effecttsgo/global-random -- socket callbacks outside Effect; relayHostLayer.ts owns the lifetime.
import { Multiplexer, type MuxStream } from "@t3tools/relay-session/mux";
import {
  RELAY_ACCOUNT_SESSION_PATH,
  RELAY_CLOSE_NOT_ALLOWED,
  RELAY_OWN_DEVICE_PATH,
  relayHostLabel,
  relayOriginHost,
} from "@t3tools/relay-session/route";
import type { KeyPair } from "@t3tools/relay-session/noise";
import {
  type HandshakeClaims,
  SecureSession,
  SessionCloseCode,
} from "@t3tools/relay-session/session";
import type * as Undici from "undici";

import { loadUndici } from "../../outboundHttp.ts";

import { forwardHttpStream, forwardWsStream, type LoopbackTarget } from "./loopbackForward.ts";
import {
  deleteRelayDevice,
  RELAY_SUBPROTOCOL,
  relayAuthHeaders,
  relayEndpoint,
} from "./relayApi.ts";
import { revokeRelayDevice } from "./relayDevices.ts";
import {
  addPendingRelayDevice,
  addRelayDevice,
  consumePairingCode,
  listRelayDevices,
  loadOrCreateHostKey,
  pairingCodeHash,
  readActiveRelayConfig,
  readRelayPreferences,
  recordRelayConnected,
  type RelayConfig,
  linkAccountCredential,
  toBase64Url,
  writeRelayConfig,
  writeRelayHostStatus,
} from "./relayStore.ts";

// undici stays outside the CLI bundle, and a single-executable loads it from disk only with require.
const { WebSocket } = loadUndici();
type WebSocket = Undici.WebSocket;

export type RelayHostLog = (
  level: "info" | "warn",
  message: string,
  fields?: Record<string, unknown>,
) => void;

/** What an admitted account device gets inside the encrypted session, to sign in to this server. */
export interface RelayAccountSession {
  /** A one-time pairing credential of this server, redeemed as a scanned link's is. */
  readonly credential: string;
  /** ISO time the credential expires. */
  readonly expiresAt: string;
  /** This computer's direct addresses, so the phone tries them before the relay next time. */
  readonly directEndpoints: ReadonlyArray<{ readonly kind: string; readonly httpBaseUrl: string }>;
}

export interface RelayHostOptions {
  readonly stateDir: string;
  readonly target: LoopbackTarget;
  readonly log?: RelayHostLog;
  /** Reconnect delays after the control socket closes; doubled up to maxMs. */
  readonly backoff?: { readonly initialMs: number; readonly maxMs: number };
  /** How often the relay settings and paired devices are reread. */
  readonly pollMs?: number;
  readonly now?: () => number;
  /** Mints the sign-in an admitted account device asks for; none answers it 404. */
  readonly issueAccountSession?: (device: {
    readonly deviceId: string;
    readonly label: string;
  }) => Promise<RelayAccountSession>;
}

export interface RelayHost {
  /** Whether the control socket is open. */
  readonly connected: () => boolean;
  readonly stop: () => Promise<void>;
}

/** Messages the relay sends on the control socket. */
type SessionMessage = {
  readonly type: "session";
  readonly sessionId: string;
  readonly deviceId: string;
  /** "account": a phone the Console's relay vouches for as the owner's; else one paired here. */
  readonly kind: "paired" | "account";
  /** The phone's name, for an account device. */
  readonly label: string;
};
type ControlMessage = { readonly type: "hello"; readonly hostId: string } | SessionMessage;

const MAX_LABEL_LENGTH = 120;

const parseControlMessage = (data: string): ControlMessage | null => {
  try {
    const value = JSON.parse(data) as Record<string, unknown>;
    if (value.type === "hello" && typeof value.hostId === "string" && value.hostId.length > 0) {
      return { type: "hello", hostId: value.hostId };
    }
    if (
      value.type === "session" &&
      typeof value.sessionId === "string" &&
      typeof value.deviceId === "string"
    ) {
      return {
        type: "session",
        sessionId: value.sessionId,
        deviceId: value.deviceId,
        kind: value.kind === "account" ? "account" : "paired",
        label: typeof value.label === "string" ? value.label.trim().slice(0, MAX_LABEL_LENGTH) : "",
      };
    }
  } catch {
    // Not JSON: ignored like any message this version does not know.
  }
  return null;
};

type Admission = "allowed" | "refused" | "pending";

/**
 * Admits a device whose key is paired with this device id, or one that brings an unused pairing
 * code minted for it; that pairs its key. On the LibraOS Console's relay, an account device is let
 * in without a code, or queued for approval while that is required here.
 */
const authorizeRelayDevice = async (input: {
  readonly stateDir: string;
  readonly config: RelayConfig;
  readonly message: SessionMessage;
  readonly deviceKey: Uint8Array;
  readonly claims: HandshakeClaims;
  readonly now: number;
}): Promise<Admission> => {
  const { deviceId } = input.message;
  const publicKey = toBase64Url(input.deviceKey);
  const devices = await listRelayDevices(input.stateDir);
  if (devices.some((entry) => entry.publicKey === publicKey && entry.deviceId === deviceId)) {
    return "allowed";
  }
  // A relay connected by hand vouches for nobody: only the Console knows the owner's account.
  if (input.message.kind === "account" && input.config.source === "libraos") {
    const at = new Date(input.now).toISOString();
    if ((await readRelayPreferences(input.stateDir)).requireApproval) {
      await addPendingRelayDevice(input.stateDir, {
        deviceId,
        publicKey,
        label: input.message.label,
        requestedAt: at,
      });
      return "pending";
    }
    await addRelayDevice(input.stateDir, {
      deviceId,
      publicKey,
      label: input.message.label,
      addedAt: at,
      kind: "account",
    });
    return "allowed";
  }
  if (input.claims.pairing === undefined) return "refused";
  const grant = await consumePairingCode(input.stateDir, input.claims.pairing, deviceId, input.now);
  if (grant === null) return "refused";
  await addRelayDevice(input.stateDir, {
    deviceId,
    publicKey,
    label: grant.label,
    addedAt: new Date(input.now).toISOString(),
    pairingCodeHash: pairingCodeHash(input.claims.pairing),
  });
  return "allowed";
};

const answerJson = (stream: MuxStream, status: number, body: unknown) => {
  stream.sendHead({
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
  stream.write(new TextEncoder().encode(JSON.stringify(body)));
  stream.end();
};

const sameConfig = (a: RelayConfig | null, b: RelayConfig) =>
  JSON.stringify(a) === JSON.stringify(b);

interface OpenSession {
  readonly session: SecureSession;
  deviceKey: string | undefined;
}

/** Keeps the control socket to the relay open and serves each session it announces. */
export const startRelayHost = (options: RelayHostOptions): RelayHost => {
  const log: RelayHostLog = options.log ?? (() => {});
  const backoff = options.backoff ?? { initialMs: 1_000, maxMs: 60_000 };
  const pollMs = options.pollMs ?? 5_000;
  const now = options.now ?? Date.now;
  const sessions = new Set<OpenSession>();
  let stopped = false;
  let control: WebSocket | undefined;
  let controlOpen = false;
  let wake: (() => void) | undefined;
  let endControl: (() => void) | undefined;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
      const timer = setTimeout(done, ms);
      wake = done;
    });

  // Settings and `relay status` run apart from this socket, so its state is kept on disk.
  let statusWritten = Promise.resolve();
  const reportStatus = (connected: boolean, refused?: "not-allowed" | "removed") => {
    statusWritten = statusWritten
      .then(() =>
        writeRelayHostStatus(options.stateDir, {
          connected,
          ...(refused === "not-allowed" ? { notAllowed: true } : {}),
          ...(refused === "removed" ? { removed: true } : {}),
          at: new Date(now()).toISOString(),
          pid: process.pid,
        }),
      )
      .catch(() => {});
  };

  const closeRevokedSessions = async () => {
    const paired = new Set((await listRelayDevices(options.stateDir)).map((d) => d.publicKey));
    for (const entry of sessions) {
      if (entry.deviceKey !== undefined && !paired.has(entry.deviceKey)) {
        entry.session.close(SessionCloseCode.NOT_AUTHORIZED, "device revoked");
      }
    }
  };

  const answerAccountSession = (message: SessionMessage, stream: MuxStream) => {
    // Its body, if any, is read and dropped; the answer does not depend on it.
    stream.onEvent = (event) => {
      if (event.type === "data") stream.release(event.credit);
    };
    const issue = options.issueAccountSession;
    if (message.kind !== "account" || issue === undefined) {
      answerJson(stream, 404, { error: "not_found" });
      return;
    }
    void issue({ deviceId: message.deviceId, label: message.label })
      .then(async (issued) => {
        if (!(await linkAccountCredential(options.stateDir, message.deviceId, issued.credential))) {
          // Revoked while the credential was minted.
          answerJson(stream, 403, { error: "revoked" });
          return;
        }
        if (!stream.closed) answerJson(stream, 200, issued);
      })
      .catch((cause: unknown) => {
        log("warn", "Could not sign in the account device", { cause: String(cause) });
        if (!stream.closed) answerJson(stream, 503, { error: "unavailable" });
      });
  };

  /** The relay goes first: a device it still lets in can ask again when that fails. */
  const removeOwnDevice = (config: RelayConfig, deviceId: string, stream: MuxStream) => {
    void deleteRelayDevice(config, deviceId)
      .then(() => revokeRelayDevice(options.stateDir, deviceId))
      .then(
        () => 204,
        (cause: unknown) => {
          log("warn", "Could not remove a relay device that asked for it", {
            cause: String(cause),
          });
          return 503;
        },
      )
      .then((status) => {
        if (stream.closed) return;
        stream.sendHead({ status, headers: {} });
        stream.end();
      });
  };

  const openSession = (
    config: RelayConfig,
    hostKey: KeyPair,
    hostId: string,
    message: SessionMessage,
  ) => {
    const socket = new WebSocket(
      relayEndpoint(
        config.relayUrl,
        `/relay/v1/host/sessions/${encodeURIComponent(message.sessionId)}`,
        true,
      ),
      { protocols: [RELAY_SUBPROTOCOL], headers: relayAuthHeaders(config) },
    );
    socket.binaryType = "arraybuffer";
    const target =
      relayHostLabel(hostId) === null
        ? options.target
        : { ...options.target, originHost: relayOriginHost(hostId) };
    let mux: Multiplexer | undefined;
    const session = SecureSession.responder({
      transport: {
        send: (data) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(data);
        },
        close: (code, reason) => socket.close(code, reason),
      },
      hostId,
      staticKeyPair: hostKey,
      authorize: (deviceKey, claims) =>
        authorizeRelayDevice({
          stateDir: options.stateDir,
          config,
          message,
          deviceKey,
          claims,
          now: now(),
        })
          .then(async (admission) => {
            if (admission === "pending") {
              // Closed here with its own code, so the phone says it waits rather than "refused".
              session.close(SessionCloseCode.PENDING_APPROVAL, "pending_approval");
              return false;
            }
            if (admission === "allowed") {
              await recordRelayConnected(
                options.stateDir,
                message.deviceId,
                new Date(now()).toISOString(),
              ).catch((cause: unknown) =>
                log("warn", "Could not record the relay device's connection", {
                  cause: String(cause),
                }),
              );
            }
            return admission === "allowed";
          })
          .catch((cause: unknown) => {
            log("warn", "Relay device check failed", { cause: String(cause) });
            return false;
          }),
      onOpen: (opened) => {
        entry.deviceKey = toBase64Url(opened.remoteStaticKey!);
        mux = new Multiplexer({
          role: "host",
          send: (frame) => opened.send(frame),
          onHttpStream: (stream, open) =>
            open.path === RELAY_ACCOUNT_SESSION_PATH && open.method === "POST"
              ? answerAccountSession(message, stream)
              : open.path === RELAY_OWN_DEVICE_PATH && open.method === "DELETE"
                ? removeOwnDevice(config, message.deviceId, stream)
                : forwardHttpStream(target, stream, open),
          onWsStream: (stream, open) => forwardWsStream(target, stream, open),
        });
      },
      onMessage: (plaintext) => mux?.receive(plaintext),
      onClose: () => {
        mux?.close();
        sessions.delete(entry);
      },
    });
    const entry: OpenSession = { session, deviceKey: undefined };
    sessions.add(entry);
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        session.close(SessionCloseCode.PROTOCOL_ERROR, "text message");
        return;
      }
      session.receive(new Uint8Array(event.data as ArrayBuffer));
    });
    socket.addEventListener("close", () => session.close(SessionCloseCode.NORMAL, "closed"));
  };

  /** Resolves when the control socket closes or the relay settings change. */
  const runControl = (config: RelayConfig, hostKey: KeyPair) =>
    new Promise<{
      readonly opened: boolean;
      readonly code?: number;
      /** The settings as it last saved them; the relay's hello can add the host id. */
      readonly config: RelayConfig;
    }>((resolve) => {
      let current = config;
      let opened = false;
      let ended = false;
      const socket = new WebSocket(relayEndpoint(config.relayUrl, "/relay/v1/host", true), {
        protocols: [RELAY_SUBPROTOCOL],
        headers: relayAuthHeaders(config),
      });
      control = socket;
      const finish = (code?: number) => {
        if (ended) return;
        ended = true;
        clearInterval(poll);
        if (code === RELAY_CLOSE_NOT_ALLOWED) reportStatus(false, "not-allowed");
        else if (code === 4401 || code === 4403) reportStatus(false, "removed");
        else if (controlOpen) reportStatus(false);
        controlOpen = false;
        control = undefined;
        endControl = undefined;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
        resolve(
          code === undefined ? { opened, config: current } : { opened, code, config: current },
        );
      };
      endControl = () => finish();
      const poll = setInterval(() => {
        void readActiveRelayConfig(options.stateDir)
          .then((next) => {
            if (!sameConfig(next, current)) finish();
          })
          .then(closeRevokedSessions)
          .catch(() => {});
      }, pollMs);
      socket.addEventListener("open", () => {
        opened = true;
        controlOpen = true;
        reportStatus(true);
        log("info", "Connected to the relay", { relay: config.relayUrl });
      });
      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        const message = parseControlMessage(event.data);
        if (message?.type === "hello" && message.hostId !== current.hostId) {
          current = { ...current, hostId: message.hostId };
          void writeRelayConfig(options.stateDir, current).catch((cause: unknown) =>
            log("warn", "Could not save the relay host id", { cause: String(cause) }),
          );
        } else if (message?.type === "session") {
          if (current.hostId === null) {
            log("warn", "Relay session refused: this host has no host id yet");
            return;
          }
          openSession(current, hostKey, current.hostId, message);
        }
      });
      socket.addEventListener("close", (event) => finish(event.code));
    });

  const isStopped = () => stopped;
  /**
   * Waits `ms`, or less if the relay settings change: turning remote access off and on again after
   * a refusal must try the new sign-in now, not after the refused backoff.
   */
  const waitUnlessConfigChanges = async (ms: number, config: RelayConfig) => {
    for (let left = ms; left > 0 && !isStopped(); left -= pollMs) {
      await sleep(Math.min(pollMs, left));
      const next = await readActiveRelayConfig(options.stateDir).catch(() => config);
      if (!sameConfig(next, config)) {
        // The refusal was for the old settings; the page must not keep showing it.
        reportStatus(false);
        return;
      }
    }
  };

  const run = async () => {
    let delay = backoff.initialMs;
    while (!isStopped()) {
      let config: RelayConfig | null = null;
      try {
        config = await readActiveRelayConfig(options.stateDir);
      } catch (cause) {
        log("warn", "Could not read the relay settings", { cause: String(cause) });
      }
      if (config === null) {
        await sleep(pollMs);
        continue;
      }
      const hostKey = await loadOrCreateHostKey(options.stateDir);
      const outcome = await runControl(config, hostKey);
      if (isStopped()) break;
      if (outcome.opened) delay = backoff.initialMs;
      if (outcome.code === undefined) continue;
      // 4401 and 4403: the token is bad or revoked; retry slowly until the settings change.
      // 4405: remote access is off for this person; retry slowly, since an admin can turn it on.
      const refused =
        outcome.code === 4401 || outcome.code === 4403 || outcome.code === RELAY_CLOSE_NOT_ALLOWED;
      const wait = refused ? backoff.maxMs : delay;
      log("warn", "Relay connection closed; reconnecting", { code: outcome.code, delayMs: wait });
      await waitUnlessConfigChanges(Math.round(wait * (0.8 + Math.random() * 0.4)), outcome.config);
      delay = Math.min(delay * 2, backoff.maxMs);
    }
  };

  const done = run().catch((cause: unknown) =>
    log("warn", "The relay host stopped", { cause: String(cause) }),
  );

  return {
    connected: () => controlOpen,
    stop: async () => {
      stopped = true;
      wake?.();
      endControl?.();
      control?.close();
      for (const entry of sessions) entry.session.close(SessionCloseCode.NORMAL, "host stopping");
      await done;
      await statusWritten;
    },
  };
};
