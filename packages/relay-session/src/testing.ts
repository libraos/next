import type { DeviceSocket, DeviceSocketFactory } from "./device.ts";
import { decodeFrame, FrameType, type HttpOpen } from "./frames.ts";
import { Multiplexer } from "./mux.ts";
import { generateKeyPair } from "./noise.ts";
import type { RelayRoute } from "./route.ts";
import { SecureSession } from "./session.ts";

export interface TestHostRequest {
  readonly open: HttpOpen;
  /** The body bytes that have arrived. */
  readonly received: () => Uint8Array;
  /** Takes the bytes that have arrived, so the device may send more. */
  readonly take: () => void;
  readonly aborted: () => boolean;
  readonly respond: (status: number) => void;
}

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** A relay with one computer behind it, in memory: the real session and streams, no network. */
export const makeTestHost = () => {
  const hostKeys = generateKeyPair();
  const requests: Array<TestHostRequest> = [];
  const open = new Set<(code: number) => void>();
  const route: RelayRoute = {
    relayUrl: "https://relay.example.test",
    hostId: "0123456789abcdef0123456789abcdef",
    hostKey: toBase64Url(hostKeys.publicKey),
    deviceToken: "cgrd-device-token",
  };
  let answersPings = true;

  const onHttpStream: ConstructorParameters<typeof Multiplexer>[0]["onHttpStream"] = (
    stream,
    head,
  ) => {
    const chunks: Array<Uint8Array> = [];
    let untaken = 0;
    let aborted = false;
    stream.onEvent = (event) => {
      if (event.type === "data") {
        chunks.push(event.data.slice());
        untaken += event.credit;
      } else if (event.type === "reset") aborted = true;
    };
    requests.push({
      open: head,
      received: () => Uint8Array.from(chunks.flatMap((chunk) => [...chunk])),
      take: () => stream.release(untaken - (untaken = 0)),
      aborted: () => aborted,
      respond: (status) => {
        stream.sendHead({ status, headers: {} });
        stream.end();
      },
    });
  };

  const connect: DeviceSocketFactory = () => {
    let mux: Multiplexer | undefined;
    const end = (code: number) => {
      if (!open.delete(end)) return;
      mux?.close();
      queueMicrotask(() => socket.onclose?.({ code, reason: "" }));
    };
    const host = SecureSession.responder({
      transport: {
        send: (data) =>
          queueMicrotask(() => socket.onmessage?.({ data: new Uint8Array(data).buffer })),
        close: end,
      },
      hostId: route.hostId,
      staticKeyPair: hostKeys,
      authorize: () => true,
      onOpen: (session) => {
        mux = new Multiplexer({
          role: "host",
          send: (frame) => session.send(frame),
          onHttpStream,
        });
      },
      onMessage: (plaintext) => {
        if (answersPings || decodeFrame(plaintext).type !== FrameType.PING) mux?.receive(plaintext);
      },
    });
    const socket: DeviceSocket = {
      binaryType: "",
      readyState: 1,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send: (data) => host.receive(data.slice()),
      close: (code = 1000) => end(code),
    };
    open.add(end);
    queueMicrotask(() => socket.onopen?.({}));
    return socket;
  };

  return {
    route,
    connect,
    requests,
    /** Leaves pings unanswered, as while they wait behind an upload on a slow link. */
    holdPings: () => {
      answersPings = false;
    },
    /** Ends every connection, as the relay does when the computer goes offline. */
    disconnect: () => {
      for (const end of open) end(4404);
    },
  };
};
