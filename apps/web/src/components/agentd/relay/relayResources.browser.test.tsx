import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { relayBaseUrl } from "@t3tools/relay-session/route";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../../test/render";

const tunnel = vi.hoisted(() => ({
  requests: [] as string[],
  bodies: new Map<string, { readonly body: BlobPart; readonly type: string }>(),
}));
const assetUrl = vi.hoisted(() => ({ current: "" }));

// Stands in for the relay transport: a relay address answers from `bodies`, as the host would
// through its tunnel; every other URL goes to the browser.
vi.mock(import("./browserRelayTransport"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    browserRelayTransport: {
      ...original.browserRelayTransport,
      fetch:
        (fallback: typeof globalThis.fetch): typeof globalThis.fetch =>
        (input, init) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
          if (!new URL(url).hostname.endsWith(".relay.invalid")) return fallback(input, init);
          tunnel.requests.push(url);
          const found = tunnel.bodies.get(url);
          return Promise.resolve(
            found === undefined
              ? new Response(null, { status: 404 })
              : new Response(new Blob([found.body]), { headers: { "content-type": found.type } }),
          );
        },
    },
  };
});
vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: () => ({
    _tag: "Success",
    url: assetUrl.current,
    expiresAt: Date.now() + 60 * 60_000,
  }),
}));
vi.mock(import("~/assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrlRefresh: () => async () => assetUrl.current,
}));

import { HtmlRenderFrame } from "~/components/chat/HtmlRenderFrame";
import { AttachmentImage } from "~/components/media/AttachmentImage";

const RELAY = relayBaseUrl({ hostId: "0123456789abcdef" });

async function pngBytes() {
  const canvas = document.createElement("canvas");
  canvas.width = 3;
  canvas.height = 2;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob!.arrayBuffer();
}

function setup() {
  tunnel.requests.length = 0;
  tunnel.bodies.clear();
}

describe("relay resources", () => {
  it("shows an image attachment from a relay address", async () => {
    setup();
    const src = `${RELAY}api/assets/attachment/photo?grant=signed`;
    tunnel.bodies.set(src, { body: await pngBytes(), type: "image/png" });
    await using screen = await render(<AttachmentImage src={src} name="photo.png" alt="photo" />);

    const image = screen.getByRole("img", { name: "photo" });
    await vi.waitFor(() => {
      const element = image.element() as HTMLImageElement;
      expect(element.getAttribute("src")).toMatch(/^blob:/);
      expect(element.complete && element.naturalWidth).toBe(3);
    });
    expect(tunnel.requests).toEqual([src]);
  });

  it("leaves an image at any other address as it was", async () => {
    setup();
    const src = "https://environment.test/api/assets/attachment/photo?grant=signed";
    await using screen = await render(<AttachmentImage src={src} name="photo.png" alt="photo" />);
    await expect.element(screen.getByRole("img", { name: "photo" })).toHaveAttribute("src", src);
    expect(tunnel.requests).toEqual([]);
  });

  it("shows a visual reply from a relay address, running its page in the sandboxed frame", async () => {
    setup();
    assetUrl.current = `${RELAY}api/assets/attachment/report?grant=signed`;
    const sizeChanged = {
      jsonrpc: "2.0",
      method: "ui/notifications/size-changed",
      params: { height: 777 },
    };
    // The frame asks for the page with the selection script in it.
    const pageUrl = `${assetUrl.current}&t3-selection=`;
    tunnel.bodies.set(pageUrl, {
      body: `<!doctype html><script>parent.postMessage(${JSON.stringify(sizeChanged)}, "*");</script>`,
      type: "text/html; charset=utf-8",
    });
    await using screen = await render(
      <HtmlRenderFrame
        environmentId={EnvironmentId.make("environment")}
        htmlRender={{ attachmentId: "relay-report", title: "Report", height: 200 }}
        threadRef={undefined}
      />,
    );

    const frame = screen.getByTitle("Report");
    await vi.waitFor(() => expect(frame.element().parentElement?.style.height).toBe("777px"));
    const shown = frame.element().getAttribute("src") ?? "";
    expect(shown).toMatch(/^data:text\/html;charset=utf-8;base64,/);
    // The theme still travels in the fragment, and the frame stays out of the app's origin.
    expect(shown).toContain("#");
    expect(frame.element().getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(tunnel.requests).toEqual([pageUrl]);
  });
});
