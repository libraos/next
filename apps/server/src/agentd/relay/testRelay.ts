// oxlint-disable effecttsgo/node-builtin-import -- an in-process relay on real sockets, for tests.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { Multiplexer } from "@t3tools/relay-session/mux";
import { RELAY_CLOSE_DEVICE_LIMIT, RELAY_CLOSE_NOT_ALLOWED } from "@t3tools/relay-session/route";
import type { KeyPair } from "@t3tools/relay-session/noise";
import { RELAY_SUBPROTOCOL, relayTokenProtocol } from "@t3tools/relay-session/route";
import { SecureSession } from "@t3tools/relay-session/session";
import type * as Undici from "undici";

import { verifyDpopProof } from "@t3tools/shared/dpop";
import { loadUndici } from "../../outboundHttp.ts";
import { WebSocketServer, type WebSocket as WsSocket } from "ws";

// undici stays outside the CLI bundle, and a single-executable loads it from disk only with require.
const { WebSocket } = loadUndici();
type WebSocket = Undici.WebSocket;

/** In the Console's own form (relayhosts.HostTokenPrefix), which a workspace host must have. */
export const TEST_HOST_TOKEN = "lrh_test-host-token-0123456789";
export const TEST_HOST_ID = "0123456789abcdef0123456789abcdef";
/** A LibraOS device sign-in's access token, which POST /v1/relay/hosts takes as the Console does. */
export const TEST_SIGN_IN_TOKEN = "device-sign-in-token";
/** The refresh token the sign-in answers with, which the Console trades for a new access token. */
export const TEST_REFRESH_TOKEN = "device-refresh-token";
export const TEST_USER_CODE = "BCDF-GHJK";
/** The first Gateway key a workspace's sign-in makes here; later ones add a suffix. */
export const TEST_WORKSPACE_GATEWAY_KEY = "lk_test-workspace-gateway-key";
export const TEST_ACCOUNT_EMAIL = "person@example.test";
export const TEST_ACCOUNT_TENANT_ID = "tenant-test";
/** This computer's own sign-in (agentd-desktop), which a token exchange mints workspace ones from. */
export const TEST_DESKTOP_SIGN_IN_TOKEN = "desktop-sign-in-token";
export const TEST_DESKTOP_REFRESH_TOKEN = "desktop-refresh-token";
/** The first workspace sign-in a token exchange mints here; later ones add a suffix. */
export const TEST_MINTED_SIGN_IN_TOKEN = "minted-sign-in-token";
export const TEST_MINTED_REFRESH_TOKEN = "minted-refresh-token";
/** The person's own Cloud workspace, by its Console id. */
export const TEST_CONSOLE_WORKSPACE_ID = "cws_0123456789abcdef";
const TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";

export interface DeviceConnection {
  readonly mux: Multiplexer;
  readonly session: SecureSession;
  readonly closed: Promise<number>;
}

/** A phone reaching the host through the relay: Noise handshake, then the multiplexer. */
export const connectDevice = (input: {
  readonly relayUrl: string;
  readonly deviceToken: string;
  readonly deviceKeys: KeyPair;
  readonly hostKey: Uint8Array;
  readonly pairingCode?: string;
  /** Sent with the first message after the handshake, before the host has answered. */
  readonly sendAtOnce?: (mux: Multiplexer) => void;
}) =>
  new Promise<DeviceConnection>((resolve, reject) => {
    const socket = new WebSocket(
      `${input.relayUrl.replace("http", "ws")}/relay/v1/device?host=${TEST_HOST_ID}`,
      { protocols: [RELAY_SUBPROTOCOL], headers: { authorization: `Bearer ${input.deviceToken}` } },
    );
    socket.binaryType = "arraybuffer";
    let resolveClosed: (code: number) => void = () => {};
    const closed = new Promise<number>((done) => (resolveClosed = done));
    let mux: Multiplexer | undefined;
    socket.addEventListener("open", () => {
      const session = SecureSession.initiator({
        transport: { send: (data) => socket.send(data), close: (code) => socket.close(code) },
        hostId: TEST_HOST_ID,
        staticKeyPair: input.deviceKeys,
        hostStaticKey: input.hostKey,
        ...(input.pairingCode === undefined ? {} : { pairingCode: input.pairingCode }),
        onOpen: (opened) => {
          mux = new Multiplexer({ role: "device", send: (frame) => opened.send(frame) });
          input.sendAtOnce?.(mux);
          resolve({ mux, session: opened, closed });
        },
        onMessage: (plaintext) => mux?.receive(plaintext),
      });
      socket.addEventListener("message", (event) =>
        session.receive(new Uint8Array(event.data as ArrayBuffer)),
      );
    });
    socket.addEventListener("close", (event) => {
      resolveClosed(event.code);
      reject(new Error(`closed ${String(event.code)}`));
    });
  });

export const listen = (server: NodeHttp.Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as NodeNet.AddressInfo).port)),
  );

const TOKEN_PROTOCOL = relayTokenProtocol("");

/** The request's token: its Authorization header, else its one token subprotocol (browsers). */
const bearer = (request: NodeHttp.IncomingMessage) => {
  const header = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
  if (header !== "") return header;
  const offered = (request.headers["sec-websocket-protocol"] ?? "")
    .split(",")
    .map((protocol) => protocol.trim())
    .filter((protocol) => protocol.startsWith(TOKEN_PROTOCOL));
  return offered.length === 1 ? offered[0]!.slice(TOKEN_PROTOCOL.length) : "";
};

/** A relay that routes and pipes as the protocol says, and never looks inside messages. */
export const startTestRelay = async () => {
  const server = NodeHttp.createServer();
  // Selects only the protocol's own subprotocol, never a token one, as the real relay does.
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (offered) => (offered.has(RELAY_SUBPROTOCOL) ? RELAY_SUBPROTOCOL : false),
  });
  const upgrades: Array<{ readonly url: string; readonly selected: string }> = [];
  const devices = new Map<string, string>();
  const accountLabels = new Map<string, string>();
  const revoked: Array<string> = [];
  const registrations: Array<string> = [];
  const requests: Array<string> = [];
  const pending = new Map<string, { device: WsSocket; queued: Array<Buffer> }>();
  const controlWaiters: Array<(socket: WsSocket) => void> = [];
  let control: WsSocket | undefined;
  // The account's computers, as the Console keeps them: each tied to the sign-in that registered
  // it. Each registration gets a new host id and token, the first TEST_HOST_ID and TEST_HOST_TOKEN.
  type Host = {
    id: string;
    token: string;
    session: string;
    environmentId: string;
    hostKey: string;
    revoked: boolean;
    devices: Array<string>;
    /** Listed to this person: false for another member's computer. */
    listed: boolean;
    /** Made by POST /v1/relay/hosts here, not put on the account by `addComputer`. */
    registered: boolean;
  };
  const hosts: Array<Host> = [];
  // Device sign-ins by access token; the first is TEST_SIGN_IN_TOKEN, later ones add a suffix.
  // `minted`: made by a token exchange, which mints none itself; `mintedBy`: from which session.
  // `gatewayWorkspace`: the workspace on the company gateway it was minted for, by name.
  type SignIn = {
    session: string;
    signedOut: boolean;
    refreshRevoked: boolean;
    minted?: boolean;
    mintedBy?: string;
    gatewayWorkspace?: string;
  };
  // The first approval answers TEST_SIGN_IN_TOKEN, which tests may also use without approving.
  const signIns = new Map<string, SignIn>([
    [TEST_SIGN_IN_TOKEN, { session: "s1", signedOut: false, refreshRevoked: false }],
    [TEST_DESKTOP_SIGN_IN_TOKEN, { session: "desktop", signedOut: false, refreshRevoked: false }],
  ]);
  const refreshTokens = new Map<string, string>([
    [TEST_REFRESH_TOKEN, TEST_SIGN_IN_TOKEN],
    [TEST_DESKTOP_REFRESH_TOKEN, TEST_DESKTOP_SIGN_IN_TOKEN],
  ]);
  // POST /oauth/token (libraos/cloud#899): off answers 404, as a Console before it does.
  let tokenExchange = false;
  // The account is on its company gateway: `gateway:NAME` names a workspace there (core#2156).
  let companyGateway = false;
  // What the next exchanges answer instead of minting, one each.
  const exchangeAnswers: Array<{ status: number; body: unknown }> = [];
  // Each exchange's form, as sent.
  const exchanges: Array<Record<string, string>> = [];
  let mints = 0;
  let approvals = 0;
  let initialRefreshToken = TEST_REFRESH_TOKEN;
  let signOuts = 0;
  let refreshTrades = 0;
  // Off, a trade answers no new refresh token and the old one stays good (RFC 6749, section 6).
  let refreshRotates = true;
  // A sign-out answered 204 that ends nothing, as when the Console's store fails; the refresh
  // token is revoked all the same, as the Console does.
  let signOutIgnored = false;
  // Sign-outs answered 503 {error: unavailable} with Retry-After, as libraos/cloud#858 does.
  let signOutUnavailable = 0;
  // Another sign-in's environment id with a different key is a 409; off, as an older Console, the
  // registration replaces that computer.
  let refuseInUse = true;
  let inUseName: unknown;
  // The plan's computers; null is no limit.
  let computerLimit: number | null = null;
  // Called as a registration is accepted, before it answers.
  let onRegistration: (() => void) | undefined;
  // What the next registrations answer instead of the host's id and token.
  let registrationAnswer: Record<string, unknown> | null = null;
  let verificationPage: string | undefined;
  // Fields the next device codes answer instead of their own, as a malformed Console might.
  let deviceCodeAnswer: Record<string, unknown> = {};
  let environmentsAnswer: Record<string, unknown> | undefined;
  // The person's plans don't include remote access: every socket closes with 4405.
  let notAllowed = false;
  // The plan's devices of one computer; null is no limit. Each counts from its first connection.
  let deviceLimit: number | null = null;
  const seenDevices = new Set<string>();
  // Gateway keys made with a device sign-in, as POST /v1/gateway-keys does; null, as a Console
  // that makes none for it, leaves the route unanswered.
  type GatewayKey = {
    id: string;
    key: string;
    name: string;
    deviceName: string;
    session: string;
    revoked: boolean;
  };
  let gatewayKeys: Array<GatewayKey> | null = null;
  // Device proof keys bound to a sign-in (cloud#917): the first one wins.
  const proofKeys: Array<{ readonly session: string; readonly thumbprint: string }> = [];
  // The status the next key deletions answer instead of revoking, as a Console that refuses them.
  const keyDeleteAnswers: Array<number> = [];
  // By key id: the status every deletion of that key answers instead of revoking it.
  const keyRefusals = new Map<string, number>();
  let nextId = 0;
  const id = () => `id${String((nextId += 1))}`;
  // The Console answers each registration a new host id and token, as when a computer registers
  // again: the first is TEST_HOST_ID and TEST_HOST_TOKEN.
  let hostCount = 0;
  const workspaceHost = () => hosts.findLast((host) => host.registered);
  // A host added by hand with its token (`relay connect`), until a registration takes its id.
  const manualHost: Host = {
    id: TEST_HOST_ID,
    token: TEST_HOST_TOKEN,
    session: "",
    environmentId: "",
    hostKey: "",
    revoked: false,
    devices: [],
    listed: false,
    registered: false,
  };
  const activeHost = (token: string) =>
    hosts.find((host) => host.token === token && !host.revoked) ??
    (token === TEST_HOST_TOKEN && workspaceHost() === undefined ? manualHost : undefined);
  // The workspace's host, or this computer's, by its token; a revoked one's is refused with 4403.
  const hostOf = (token: string) => {
    const host = activeHost(token);
    if (host !== undefined) return host.registered || host === manualHost ? host : undefined;
    return hosts.some((each) => each.token === token) ? ("revoked" as const) : undefined;
  };
  const signInOf = (request: NodeHttp.IncomingMessage) => {
    const found = signIns.get(bearer(request));
    return found === undefined || found.signedOut ? undefined : found;
  };
  const revokeHosts = (matches: (host: Host) => boolean) => {
    for (const host of hosts)
      if (!host.revoked && matches(host)) {
        host.revoked = true;
        for (const deviceId of host.devices) revoked.push(deviceId);
      }
    // As the Console does: every connection of a revoked host and its devices closes with 4403.
    if (workspaceHost()?.revoked !== false) {
      for (const client of wss.clients) client.close(4403, "revoked");
      control = undefined;
    }
  };
  const body = (request: NodeHttp.IncomingMessage) =>
    new Promise<string>((resolve) => {
      const chunks: Array<Buffer> = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
  const json = (response: NodeHttp.ServerResponse, status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  };

  const handle = async (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => {
    requests.push(`${request.method ?? ""} ${request.url ?? ""}`);
    // The Console's device sign-in, approved at once: the code, then the sign-in's access token.
    if (request.method === "POST" && request.url === "/v1/device/code") {
      const origin = `http://${request.headers.host ?? ""}`;
      const verificationUri = verificationPage ?? `${origin}/device`;
      return json(response, 200, {
        device_code: "test-device-code",
        user_code: TEST_USER_CODE,
        verification_uri: verificationUri,
        verification_uri_complete: `${verificationUri}?user_code=${encodeURIComponent(TEST_USER_CODE)}`,
        expires_in: 600,
        interval: 1,
        ...deviceCodeAnswer,
      });
    }
    if (request.method === "POST" && request.url === "/v1/device/token") {
      const form = new URLSearchParams(await body(request));
      if (form.get("grant_type") === "refresh_token") {
        // A refresh token is traded only while its sign-in stands and it isn't revoked.
        const accessToken = refreshTokens.get(form.get("refresh_token") ?? "");
        const signIn = accessToken === undefined ? undefined : signIns.get(accessToken);
        if (
          accessToken === undefined ||
          signIn === undefined ||
          signIn.signedOut ||
          signIn.refreshRevoked
        )
          return json(response, 400, { error: "invalid_grant" });
        refreshTrades += 1;
        // The Console answers a new refresh token with each trade.
        const next = `${form.get("refresh_token") ?? ""}-r${String(refreshTrades)}`;
        refreshTokens.set(next, accessToken);
        return json(response, 200, {
          access_token: accessToken,
          ...(refreshRotates ? { refresh_token: next } : {}),
          expires_in: 3600,
          email: TEST_ACCOUNT_EMAIL,
        });
      }
      approvals += 1;
      const n = approvals === 1 ? "" : `-${String(approvals)}`;
      const accessToken = `${TEST_SIGN_IN_TOKEN}${n}`;
      const refreshToken = `${initialRefreshToken}${n}`;
      if (approvals > 1) {
        signIns.set(accessToken, {
          session: `s${String(approvals)}`,
          signedOut: false,
          refreshRevoked: false,
        });
      }
      refreshTokens.set(refreshToken, accessToken);
      return json(response, 200, {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: 3600,
        email: TEST_ACCOUNT_EMAIL,
        tenant_id: TEST_ACCOUNT_TENANT_ID,
        workspace: "Personal",
      });
    }
    // The token exchange: a sign-in of its own for one of the person's workspaces, from this
    // computer's own sign-in, answered as an approved device code is.
    if (request.method === "POST" && request.url === "/oauth/token") {
      const form = new URLSearchParams(await body(request));
      exchanges.push(Object.fromEntries(form));
      const scripted = exchangeAnswers.shift();
      if (scripted !== undefined) return json(response, scripted.status, scripted.body);
      if (!tokenExchange) return json(response, 404, { error: "not_found" });
      if (form.get("grant_type") !== TOKEN_EXCHANGE_GRANT)
        return json(response, 400, { error: "unsupported_grant_type" });
      if (
        form.get("client_id") !== "agentd-desktop" ||
        form.get("subject_token_type") !== ACCESS_TOKEN_TYPE ||
        form.getAll("audience").length !== 1
      )
        return json(response, 400, { error: "invalid_request" });
      const subject = signIns.get(form.get("subject_token") ?? "");
      if (subject === undefined || subject.signedOut || subject.minted === true)
        return json(response, 400, { error: "invalid_grant" });
      const audience = form.get("audience") ?? "";
      const gatewayWorkspace = companyGateway
        ? /^gateway:([a-z0-9][a-z0-9-]{0,39})$/.exec(audience)?.[1]
        : undefined;
      if (audience !== TEST_CONSOLE_WORKSPACE_ID && gatewayWorkspace === undefined)
        return json(response, 400, { error: "invalid_target" });
      // Minting again for one name signs the earlier sign-in out, and its host with it.
      for (const earlier of signIns.values())
        if (gatewayWorkspace !== undefined && earlier.gatewayWorkspace === gatewayWorkspace) {
          earlier.signedOut = true;
          earlier.refreshRevoked = true;
          revokeHosts((host) => host.session === earlier.session);
        }
      mints += 1;
      const n = mints === 1 ? "" : `-${String(mints)}`;
      const accessToken = `${TEST_MINTED_SIGN_IN_TOKEN}${n}`;
      const refreshToken = `${TEST_MINTED_REFRESH_TOKEN}${n}`;
      signIns.set(accessToken, {
        session: `m${String(mints)}`,
        signedOut: false,
        refreshRevoked: false,
        minted: true,
        mintedBy: subject.session,
        ...(gatewayWorkspace === undefined ? {} : { gatewayWorkspace }),
      });
      refreshTokens.set(refreshToken, accessToken);
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return response.end(
        JSON.stringify({
          access_token: accessToken,
          refresh_token: refreshToken,
          token_type: "Bearer",
          issued_token_type: ACCESS_TOKEN_TYPE,
          expires_in: 86400,
          tenant_id: TEST_ACCOUNT_TENANT_ID,
          workspace: "Personal",
          email: TEST_ACCOUNT_EMAIL,
          workspace_id: gatewayWorkspace === undefined ? audience : `gw:${gatewayWorkspace}`,
        }),
      );
    }
    // Signing a device out revokes the host it registered, as on the Console's Devices page.
    if (request.method === "POST" && request.url === "/v1/device/sign-out") {
      // A sign-in already out is answered 204 again, as the Console does; an unknown token is 401.
      const signIn = signIns.get(bearer(request));
      if (signIn === undefined) return json(response, 401, { error: "unauthorized" });
      if (signIn.signedOut) return response.writeHead(204).end();
      if (signOutUnavailable > 0) {
        signOutUnavailable -= 1;
        response.writeHead(503, { "content-type": "application/json", "retry-after": "7" });
        return response.end(JSON.stringify({ error: "unavailable" }));
      }
      signIn.refreshRevoked = true;
      if (!signOutIgnored) {
        signOuts += 1;
        signIn.signedOut = true;
        revokeHosts((host) => host.session === signIn.session);
      }
      return response.writeHead(204).end();
    }
    // The account's computers; a signed-out sign-in's token is refused.
    if (request.method === "GET" && request.url === "/v1/environments") {
      if (signInOf(request) === undefined)
        return json(response, 401, {
          error: "unauthorized",
          code: "auth_invalid",
          reason: "invalid_bearer",
        });
      return json(
        response,
        200,
        environmentsAnswer ?? {
          environments: hosts
            .filter((host) => !host.revoked && host.listed)
            .map((host) => ({
              environmentId: host.environmentId,
              label: host.session,
              kind: "computer",
            })),
        },
      );
    }
    // The Console's registration: a signed-in computer gets its host id and token, the token once.
    if (request.method === "POST" && request.url === "/v1/relay/hosts") {
      const text = await body(request);
      const signIn = signInOf(request);
      if (signIn === undefined) return json(response, 401, { error: "unauthorized" });
      if (notAllowed)
        return json(response, 403, {
          error: "relay_not_allowed",
          message: "no remote access in the plan",
        });
      const spec = JSON.parse(text) as { environment_id: string; host_key: string };
      const others = hosts.filter(
        (host) =>
          !host.revoked &&
          host.session !== signIn.session &&
          host.environmentId !== spec.environment_id,
      );
      const clash = hosts.find(
        (host) =>
          !host.revoked &&
          host.session !== signIn.session &&
          host.environmentId === spec.environment_id &&
          host.hostKey !== spec.host_key,
      );
      if (refuseInUse && clash !== undefined)
        return json(response, 409, {
          error: "environment_in_use",
          message: "another computer uses it",
          computer: { id: clash.id, name: inUseName === undefined ? clash.session : inUseName },
        });
      // The Console decides an id in use before the plan's cap.
      if (computerLimit !== null && others.length >= computerLimit)
        return json(response, 409, {
          error: "too_many_computers",
          message: "your plan's computers are in use",
          plan_needed: "pro",
        });
      registrations.push(text);
      onRegistration?.();
      // Today's Console: an earlier host of the same sign-in, or with the same id, is replaced.
      revokeHosts(
        (host) => host.session === signIn.session || host.environmentId === spec.environment_id,
      );
      hostCount += 1;
      const n = hostCount === 1 ? "" : String(hostCount);
      const made: Host = {
        id: `${TEST_HOST_ID.slice(0, TEST_HOST_ID.length - n.length)}${n}`,
        token: `${TEST_HOST_TOKEN}${n}`,
        session: signIn.session,
        environmentId: spec.environment_id,
        hostKey: spec.host_key,
        revoked: false,
        devices: [],
        listed: true,
        registered: true,
      };
      hosts.push(made);
      if (registrationAnswer !== null) return json(response, 201, registrationAnswer);
      response.writeHead(201, { "content-type": "application/json", "cache-control": "no-store" });
      return response.end(
        JSON.stringify({ host_id: made.id, host_token: made.token, name: "computer" }),
      );
    }
    if (
      gatewayKeys !== null &&
      request.method === "POST" &&
      request.url === "/v1/device/proof-key"
    ) {
      const signIn = signInOf(request);
      if (signIn === undefined) return json(response, 401, { error: "unauthorized" });
      const proof = verifyDpopProof({
        proof: request.headers.dpop as string | undefined,
        method: "POST",
        url: `http://127.0.0.1:${String((server.address() as NodeNet.AddressInfo).port)}/v1/device/proof-key`,
        // The fake checks the key, method, URL and signature, not the clock.
        nowEpochSeconds: 0,
        maxAgeSeconds: Number.MAX_SAFE_INTEGER,
      });
      if (!proof.ok) return json(response, 400, { error: "invalid_dpop" });
      const bound = proofKeys.find((each) => each.session === signIn.session);
      if (bound !== undefined && bound.thumbprint !== proof.thumbprint)
        return json(response, 409, { error: "proof_key_bound" });
      if (bound === undefined)
        proofKeys.push({ session: signIn.session, thumbprint: proof.thumbprint });
      return json(response, 200, { bound: true });
    }
    if (gatewayKeys !== null && request.url?.startsWith("/v1/gateway-keys")) {
      const signIn = signInOf(request);
      if (signIn === undefined) return json(response, 401, { error: "unauthorized" });
      if (request.method === "POST" && request.url === "/v1/gateway-keys") {
        const spec = JSON.parse(await body(request)) as { name: string; device_name: string };
        const n = gatewayKeys.length === 0 ? "" : `-${String(gatewayKeys.length + 1)}`;
        const made: GatewayKey = {
          id: `gk${String(gatewayKeys.length + 1)}`,
          key: `${TEST_WORKSPACE_GATEWAY_KEY}${n}`,
          name: spec.name,
          deviceName: spec.device_name,
          session: signIn.session,
          revoked: false,
        };
        gatewayKeys.push(made);
        // Console's hint: the key's first characters, which its API keys page shows.
        const hint = made.key.slice(0, 9);
        return json(response, 201, { id: made.id, key: made.key, hint, name: made.name });
      }
      const match = /^\/v1\/gateway-keys\/([^/]+)$/.exec(request.url);
      const found = gatewayKeys.find(
        (each) => each.id === decodeURIComponent(match?.[1] ?? "") && !each.revoked,
      );
      if (request.method === "DELETE" && match !== null) {
        const refused =
          keyRefusals.get(decodeURIComponent(match[1] ?? "")) ?? keyDeleteAnswers.shift();
        if (refused !== undefined) return json(response, refused, { error: "refused" });
        if (found === undefined) return json(response, 404, { error: "not_found" });
        found.revoked = true;
        return response.writeHead(204).end();
      }
    }
    const host = activeHost(bearer(request));
    if (host === undefined) return response.writeHead(401).end();
    if (request.method === "POST" && request.url === "/relay/v1/devices") {
      if (notAllowed)
        return json(response, 403, {
          error: { type: "relay_not_allowed", message: "not turned on" },
        });
      const deviceId = id();
      const deviceToken = `device-token-${deviceId}`;
      devices.set(deviceToken, deviceId);
      host.devices.push(deviceId);
      return json(response, 200, { deviceId, deviceToken });
    }
    const revoke = /^\/relay\/v1\/devices\/([^/]+)$/.exec(request.url ?? "");
    if (request.method === "DELETE" && revoke !== null) {
      const deviceId = decodeURIComponent(revoke[1]!);
      for (const [token, owner] of devices) if (owner === deviceId) devices.delete(token);
      seenDevices.delete(deviceId);
      revoked.push(deviceId);
      return response.writeHead(204).end();
    }
    response.writeHead(404).end();
  };
  server.on("request", (request, response) => void handle(request, response));

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://relay");
    wss.handleUpgrade(request, socket, head, (ws) => {
      upgrades.push({ url: request.url ?? "", selected: ws.protocol });
      if (notAllowed) return ws.close(RELAY_CLOSE_NOT_ALLOWED, "not allowed");
      if (url.pathname === "/relay/v1/host") {
        const host = hostOf(bearer(request));
        if (host === "revoked") return ws.close(4403, "revoked");
        if (host === undefined) return ws.close(4401, "bad token");
        control?.close(1000, "replaced");
        control = ws;
        ws.on("close", () => {
          if (control === ws) control = undefined;
        });
        ws.send(JSON.stringify({ type: "hello", hostId: host.id }));
        controlWaiters.splice(0).forEach((resolve) => resolve(ws));
        return;
      }
      if (url.pathname === "/relay/v1/device") {
        const deviceId = devices.get(bearer(request));
        if (deviceId === undefined) return ws.close(4401, "bad token");
        if (control === undefined) return ws.close(4404, "host offline");
        if (!seenDevices.has(deviceId) && deviceLimit !== null && seenDevices.size >= deviceLimit)
          return ws.close(RELAY_CLOSE_DEVICE_LIMIT, "device limit");
        seenDevices.add(deviceId);
        const sessionId = id();
        const entry = { device: ws, queued: [] as Array<Buffer> };
        pending.set(sessionId, entry);
        ws.on("message", (data: Buffer) => entry.queued.push(data));
        const label = accountLabels.get(deviceId);
        control.send(
          JSON.stringify({
            type: "session",
            sessionId,
            deviceId,
            ...(label === undefined ? { kind: "paired" } : { kind: "account", label }),
          }),
        );
        return;
      }
      const match = /^\/relay\/v1\/host\/sessions\/(.+)$/.exec(url.pathname);
      const entry = match ? pending.get(match[1]!) : undefined;
      const host = hostOf(bearer(request));
      if (host === "revoked") return ws.close(4403, "revoked");
      if (entry === undefined || host === undefined) return ws.close(4404, "unknown");
      pending.delete(match![1]!);
      const { device } = entry;
      device.removeAllListeners("message");
      for (const data of entry.queued) ws.send(data, { binary: true });
      device.on("message", (data: Buffer) => ws.send(data, { binary: true }));
      ws.on("message", (data: Buffer) => device.send(data, { binary: true }));
      // Close codes are passed on so the test can tell why a session ended.
      const passOn = (to: WsSocket) => (code: number, reason: Buffer) =>
        to.close(code >= 3000 && code <= 4999 ? code : 1000, reason.toString());
      device.on("close", passOn(ws));
      ws.on("close", passOn(device));
    });
  });

  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${String(port)}`,
    /** Device ids revoked with DELETE /relay/v1/devices/{id}. */
    revoked,
    /** The body of each accepted POST /v1/relay/hosts. */
    registrations,
    /** Whether the workspace's host is revoked (or none was registered), and sign-outs done. */
    hostRevoked: () => workspaceHost()?.revoked !== false,
    signOuts: () => signOuts,
    /** Makes POST /v1/gateway-keys answer a key for a signed-in device, as Console does. */
    makeGatewayKeys: () => void (gatewayKeys ??= []),
    /** Each Gateway key made, with the request that named it, and whether it was revoked. */
    gatewayKeys: () => [...(gatewayKeys ?? [])],
    /** Each sign-in's bound device proof key, by its RFC 7638 thumbprint. */
    proofKeys: () => [...proofKeys],
    /** The next key deletions answer these statuses, one each, and revoke nothing. */
    refuseGatewayKeyDeletes: (...statuses: ReadonlyArray<number>) =>
      void keyDeleteAnswers.push(...statuses),
    /** Every deletion of this key answers `status` and revokes nothing. */
    refuseGatewayKeyDelete: (id: string, status: number) => void keyRefusals.set(id, status),
    rotateRefreshTokens: (on: boolean) => void (refreshRotates = on),
    /** Answers POST /oauth/token, minting a workspace's sign-in, as Console with cloud#899 does. */
    exchangeTokens: (on: boolean) => void (tokenExchange = on),
    /** The exchange also takes a workspace on the account's company gateway, by its name. */
    exchangeForCompanyGateway: () => void (tokenExchange = companyGateway = true),
    /** The next exchanges answer these, one each, and mint nothing. */
    answerExchanges: (...answers: ReadonlyArray<{ status: number; body: unknown }>) =>
      void exchangeAnswers.push(...answers),
    /** Each token exchange's form fields, as sent. */
    exchanges,
    /** Whether the sign-in with this access token is signed out. */
    signedOut: (accessToken: string) => signIns.get(accessToken)?.signedOut === true,
    /**
     * Ends a sign-in as an admin does on Devices: with it go the sign-ins it minted, the computers
     * they registered and the Gateway keys they made. The computer it was made on isn't told.
     */
    endSignIn: (accessToken: string) => {
      const ended = signIns.get(accessToken);
      if (ended === undefined) return;
      for (const signIn of signIns.values()) {
        if (signIn !== ended && signIn.mintedBy !== ended.session) continue;
        signIn.signedOut = true;
        signIn.refreshRevoked = true;
        for (const key of gatewayKeys ?? []) if (key.session === signIn.session) key.revoked = true;
        revokeHosts((host) => host.session === signIn.session);
      }
    },
    /** The person signs in again on this computer: a sign-in of its own, with these tokens. */
    signInAgain: (accessToken: string, refreshToken: string) => {
      signIns.set(accessToken, { session: accessToken, signedOut: false, refreshRevoked: false });
      refreshTokens.set(refreshToken, accessToken);
    },
    refreshTrades: () => refreshTrades,
    /** The account's active computers. */
    activeHosts: () =>
      hosts
        .filter((host) => !host.revoked)
        .map((host) => ({ id: host.id, environmentId: host.environmentId, hostKey: host.hostKey })),
    /** Puts another computer on the account, under a sign-in of its own, with one paired device. */
    addComputer: (input: {
      readonly environmentId: string;
      readonly hostKey: string;
      readonly listed?: boolean;
    }) => {
      const deviceId = id();
      hosts.push({
        id: `computer-${deviceId}`,
        token: `lrh_computer-${deviceId}-0123456789`,
        session: `computer-${deviceId}`,
        environmentId: input.environmentId,
        hostKey: input.hostKey,
        revoked: false,
        devices: [deviceId],
        listed: input.listed ?? true,
        registered: false,
      });
      return deviceId;
    },
    /** The owner removes the workspace's host on My computers, as Console's page does. */
    removeOnMyComputers: () => {
      const host = workspaceHost();
      if (host !== undefined) revokeHosts((each) => each === host);
    },
    /** The name a 409 environment_in_use gives the computer holding the id; undefined: its own. */
    nameInUseComputer: (name: unknown) => void (inUseName = name),
    /** Answers sign-outs 204 without signing anything out (the refresh token is revoked). */
    ignoreSignOuts: (value: boolean) => void (signOutIgnored = value),
    /** Answers the next `count` sign-outs 503 with Retry-After. */
    failSignOuts: (count: number) => void (signOutUnavailable = count),
    /** Off: replaces another sign-in's computer with the same id, as an older Console does. */
    refuseEnvironmentInUse: (value: boolean) => void (refuseInUse = value),
    /** The plan's computers; null is no limit. */
    limitComputers: (value: number | null) => void (computerLimit = value),
    /** The plan's devices of one computer; null is no limit. */
    limitDevices: (value: number | null) => void (deviceLimit = value),
    /** Runs `check` as each registration is accepted, before its answer goes out. */
    onRegistration: (check: () => void) => void (onRegistration = check),
    /** Answers the next registrations with this body. */
    answerRegistration: (body: Record<string, unknown> | null) => void (registrationAnswer = body),
    answerEnvironments: (body?: Record<string, unknown>) => void (environmentsAnswer = body),
    setVerificationPage: (url: string) => void (verificationPage = url),
    answerDeviceCode: (fields: Record<string, unknown>) => void (deviceCodeAnswer = fields),
    setRefreshToken: (token: string) => void (initialRefreshToken = token),
    /** The method and path of every HTTP request, answered or not. */
    requests,
    /** Each WebSocket upgrade's request URL and the subprotocol the relay selected. */
    upgrades,
    /** A device token; give `deviceId` to stand in for a relay that kept a revoked device's id. */
    mintDevice: (deviceId = id()) => {
      const deviceToken = `device-token-${deviceId}`;
      devices.set(deviceToken, deviceId);
      return { deviceId, deviceToken };
    },
    /** A token for a phone signed in to the host owner's account, announced as the Console does. */
    mintAccountDevice: (label: string) => {
      const deviceId = id();
      const deviceToken = `device-token-${deviceId}`;
      devices.set(deviceToken, deviceId);
      accountLabels.set(deviceId, label);
      return { deviceId, deviceToken };
    },
    /** Turns remote access off (every open socket closes with 4405) or back on. */
    setNotAllowed: (value: boolean) => {
      notAllowed = value;
      if (value)
        for (const client of wss.clients) client.close(RELAY_CLOSE_NOT_ALLOWED, "not allowed");
    },
    nextControl: () => new Promise<WsSocket>((resolve) => controlWaiters.push(resolve)),
    dropControl: () => control?.terminate(),
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};
