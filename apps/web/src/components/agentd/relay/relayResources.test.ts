import { relayBaseUrl } from "@t3tools/relay-session/route";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const tunnel = vi.hoisted(() => ({ requests: [] as string[] }));

// The transport's own routing is tested with it; here it stands in for one tunnel.
vi.mock("./browserRelayTransport", () => ({
  browserRelayTransport: {
    fetch:
      (fallback: typeof globalThis.fetch): typeof globalThis.fetch =>
      (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!new URL(url).hostname.endsWith(".relay.invalid")) return fallback(input, init);
        tunnel.requests.push(url);
        return Promise.resolve(new Response("through the tunnel"));
      },
  },
}));

import { isRelayResourceUrl, makeRelayResources, relayFetch } from "./relayResources";

const RELAY = relayBaseUrl({ hostId: "0123456789abcdef" });
const ASSET = `${RELAY}api/assets/attachment?grant=signed`;

function respondWith(body: BlobPart, type: string, status = 200) {
  return vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(new Response(new Blob([body]), { status, headers: { "content-type": type } })),
  );
}

/** Subscribes and resolves once the resource settles (it never settles for other URLs). */
function settled(
  resources: ReturnType<typeof makeRelayResources>,
  ...args: Parameters<typeof resources.read>
) {
  let unsubscribe = () => {};
  const changed = new Promise<void>((resolve) => {
    unsubscribe = resources.subscribe(...args, resolve);
  });
  return { changed, unsubscribe: () => unsubscribe() };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  tunnel.requests.length = 0;
});

describe("isRelayResourceUrl", () => {
  it("knows only relay addresses", () => {
    expect(isRelayResourceUrl(ASSET)).toBe(true);
    expect(isRelayResourceUrl(`${RELAY}#t3-theme`)).toBe(true);
    expect(isRelayResourceUrl("https://environment.test/api/assets/x")).toBe(false);
    expect(isRelayResourceUrl("https://environment.test/?next=https://a.relay.invalid/")).toBe(
      false,
    );
    expect(isRelayResourceUrl("https://a.relay.invalid.example.test/")).toBe(false);
    expect(isRelayResourceUrl(`data:text/plain,${"x".repeat(1000)}.relay.invalid`)).toBe(false);
    expect(isRelayResourceUrl("blob:https://app.test/0f1e")).toBe(false);
  });
});

describe("relayFetch", () => {
  it("sends a relay address through the transport and any other URL to fetch", async () => {
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("from the network"));

    await expect((await relayFetch(ASSET)).text()).resolves.toBe("through the tunnel");
    expect(tunnel.requests).toEqual([ASSET]);
    expect(network).not.toHaveBeenCalled();

    await expect((await relayFetch("https://environment.test/x")).text()).resolves.toBe(
      "from the network",
    );
    expect(network.mock.calls).toEqual([["https://environment.test/x"]]);
    expect(tunnel.requests).toEqual([ASSET]);
  });
});

describe("makeRelayResources", () => {
  it("passes any other URL through untouched, without fetching", () => {
    const fetch = respondWith("png", "image/png");
    const resources = makeRelayResources(fetch);
    for (const src of [
      "https://environment.test/a.png?grant=1#x",
      "blob:https://app.test/1",
      "data:image/png;base64,AA",
    ]) {
      const unsubscribe = resources.subscribe(src, "image", () => {});
      expect(resources.read(src, "image")).toBe(src);
      unsubscribe();
    }
    expect(resources.read(null, "image")).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("gives a relay address an object URL of the bytes, keeping its fragment", async () => {
    const fetch = respondWith("png bytes", "image/png");
    const resources = makeRelayResources(fetch);
    const src = `${ASSET}#markdown-size=10x10`;
    expect(resources.read(src, "image")).toBeUndefined();

    const first = settled(resources, src, "image");
    const second = settled(resources, src, "image");
    await first.changed;

    const shown = resources.read(src, "image")!;
    expect(shown).toMatch(/^blob:.*#markdown-size=10x10$/);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(ASSET, { signal: expect.any(AbortSignal) });
    const blob = await (await globalThis.fetch(shown.split("#")[0]!)).blob();
    expect(blob.type).toBe("image/png");
    await expect(blob.text()).resolves.toBe("png bytes");
    first.unsubscribe();
    second.unsubscribe();
  });

  it("does not let an image or media element receive a page as the app's own origin", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const image = makeRelayResources(respondWith(svg, "image/svg+xml"));
    const svgWait = settled(image, ASSET, "image");
    await svgWait.changed;
    expect(image.read(ASSET, "image")).toBe(`data:image/svg+xml;base64,${btoa(svg)}`);
    svgWait.unsubscribe();

    const page = makeRelayResources(respondWith("<script>1</script>", "text/html; charset=utf-8"));
    const pageWait = settled(page, ASSET, "media");
    await pageWait.changed;
    const asMedia = await (await globalThis.fetch(page.read(ASSET, "media")!)).blob();
    expect(asMedia.type).toBe("application/octet-stream");
    pageWait.unsubscribe();

    // A sandboxed frame gets the page as a data: URL: opened in a tab, it has no app origin.
    const frameWait = settled(page, ASSET, "document");
    await frameWait.changed;
    expect(page.read(ASSET, "document")).toBe(
      `data:text/html;charset=utf-8;base64,${btoa("<script>1</script>")}`,
    );
    frameWait.unsubscribe();
  });

  it("hands back the address after a failed fetch, so the element reports its error", async () => {
    const resources = makeRelayResources(respondWith("gone", "text/plain", 403));
    const wait = settled(resources, ASSET, "image");
    await wait.changed;
    expect(resources.read(ASSET, "image")).toBe(ASSET);
    wait.unsubscribe();
  });

  it("keeps the bytes a while after the last element lets go, then revokes them", async () => {
    vi.useFakeTimers();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const fetch = respondWith("png", "image/png");
    const resources = makeRelayResources(fetch, { releaseDelayMs: 1_000 });
    const wait = settled(resources, ASSET, "image");
    await wait.changed;
    const shown = resources.read(ASSET, "image");
    wait.unsubscribe();

    // A remount before the delay reuses them.
    const again = resources.subscribe(ASSET, "image", () => {});
    expect(resources.read(ASSET, "image")).toBe(shown);
    again();
    vi.advanceTimersByTime(999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith(shown);
    expect(resources.read(ASSET, "image")).toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
