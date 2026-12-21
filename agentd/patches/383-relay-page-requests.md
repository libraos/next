# Relay page requests: what the page loads itself reaches a relay host too

A relay environment's address, `https://<host id>.relay.invalid/` (`relay-web.md`), resolves only
inside the app's relay transport, and until now only the runtime's HTTP client and WebSocket went
through it. Anything the page loaded itself failed: image attachments, markdown images, visual
replies, file previews, video, audio, downloads and project icons.

`apps/web/src/components/agentd/relay/relayResources.ts` adds two things. `relayFetch` is the
transport's fetch with the browser's as fallback; the code that read an asset with plain `fetch`
uses it. `useRelayResourceUrl` gives an `<img>`, `<video>`, `<audio>` or frame an object URL of a
relay address's bytes, fetched through the tunnel, shared by every element showing it and revoked
30 s after the last one unmounts. Any other URL comes back unchanged, with no fetch, so local and
direct environments behave exactly as before. A failed fetch hands back the address itself, so the
element fails and shows its usual error and retry.

An object URL has the app's own origin, and keeps it when a reader opens it in a tab outside the
sandboxed frame that showed it. So an object URL never carries a page or SVG. For an image or media
element, a type it does not expect is typed `application/octet-stream`. SVG for an image, and a page
or any other active type for a frame, goes as a `data:` URL. A `data:` document always has an opaque
origin, in the frame and in a tab. A page over 32 MB is not shown through the relay.

The asset URLs are already signed grants, so nothing else is needed for authorization. The relay
host forwards them to the server on loopback (`loopbackForward.ts`), where the grant is checked as. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
on a direct connection.

A Service Worker could catch these requests without changing each element. It was not used: it
cannot see a frame's navigation to another origin, so frames would still need this code. It would
also need its own tunnel or a round trip to the page for every request, it runs for every request
the app makes, and the desktop app's custom scheme would need extra setup to support it.

Limits, only for relay environments: a visual reply's page loses the server's Content Security
Policy and sandbox header, so on desktop it may not load scripts or fonts from the web (inline
ones and images still work). The whole file is held in memory, which the tunnel does anyway because
it buffers each response, so a large video loads completely before it plays. Not covered yet: MCP
app frames (they put the colour scheme in the URL's query), the large text viewer's worker, "Open in
browser" links, and the small app and tool icons, which fall back to a generic icon.

## Upstream files changed

- `apps/web/src/components/media/AttachmentImage.tsx`: shows a relay address through the hook
  (chat image attachments, the expanded image viewer, file preview images).
- `apps/web/src/components/chat/ChatMarkdownMedia.tsx`: markdown images, the same way. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/media/MediaVideoPlayer.tsx`: video, fetched only once the player would. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  load it.
- `apps/web/src/components/files/AudioPreview.tsx`: both audio players. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/files/BrowserDocumentFrame.tsx`: visual replies, HTML file previews and. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  the native PDF frame; a next revision still loading is not shown as a blank page.
- `apps/web/src/assets/assetFileDownload.ts`, `apps/web/src/components/files/readBinaryPreview.ts`,
  `readBoundedDocument.ts`, `FontViewer.tsx`, `OfficeViewer.tsx`, `OpenXmlOfficeViewer.tsx`, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `LargeTextViewer.tsx`, `AttachmentFilePreview.tsx`, `FilePreviewPanel.tsx`, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `apps/web/src/components/media/mediaContent.ts`, `apps/web/src/components/ChatView.logic.ts`, See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  `apps/web/src/components/chat/useComposerContextImport.ts`: read assets with `relayFetch`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/assets/projectFaviconCache.ts`: project icons load with `relayFetch`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
