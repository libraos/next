import * as Effect from "effect/Effect";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));
vi.mock("./methods/notificationBadge.ts", () => ({ installNotificationBadge: () => Effect.void }));
vi.mock("./methods/preview.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./methods/preview.ts")>()),
  installPreviewEventForwarding: () => Effect.void,
}));
vi.mock("./methods/window.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./methods/window.ts")>()),
  installRelayTelemetryEnabled: () => Effect.void,
}));

import * as IpcChannels from "./channels.ts";
import * as DesktopIpc from "./DesktopIpc.ts";
import { installDesktopIpcHandlers } from "./DesktopIpcHandlers.ts";

it.effect("does not register the hidden cookie import and custom frontend handlers", () =>
  Effect.gen(function* () {
    const channels = new Set<string>();
    const ipc: DesktopIpc.DesktopIpc["Service"] = {
      handle: ({ channel }) => Effect.sync(() => void channels.add(channel)),
      handleSync: ({ channel }) => Effect.sync(() => void channels.add(channel)),
    };
    // The fake registers channels without running handlers, so their services are never read.
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- The fixture injects only the IPC methods the test exercises.
    const install = installDesktopIpcHandlers() as Effect.Effect<
      void,
      DesktopIpc.DesktopIpcRegistrationError,
      DesktopIpc.DesktopIpc
    >;
    yield* install.pipe(Effect.provideService(DesktopIpc.DesktopIpc, ipc));

    assert.isTrue(channels.has(IpcChannels.PREVIEW_CREATE_TAB_CHANNEL));
    assert.isFalse(channels.has(IpcChannels.PREVIEW_IMPORT_SOURCES_CHANNEL));
    assert.isFalse(channels.has(IpcChannels.PREVIEW_IMPORT_COOKIES_CHANNEL));
    assert.isTrue(channels.has(IpcChannels.IS_CUSTOM_FRONTEND_CHANNEL));
    assert.isFalse(channels.has(IpcChannels.CHOOSE_CUSTOM_FRONTEND_CHANNEL));
    assert.isFalse(channels.has(IpcChannels.RESTORE_BUNDLED_FRONTEND_CHANNEL));
  }),
);
