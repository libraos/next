# Console requests keep their Origin

- `apps/desktop/src/window/RemoteRequestHeaders.ts`: a `preserveOriginFor` list of origins whose requests keep `Origin` and `Sec-Fetch-*`.
- `apps/desktop/src/window/DesktopWindow.ts`: list the LibraOS Console there. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/window/RemoteRequestHeaders.test.ts`: the Console keeps `Origin`; a look-alike host does not.

The main window drops `Origin` on remote requests so origin-checking reverse proxies accept Desktop. The LibraOS Console sends `Access-Control-Allow-Origin` only when the request has an `Origin`, and Chromium checks CORS against the page's origin whatever the header says, so the renderer's device sign-in failed with "Could not reach LibraOS" (#598). A development Console on this machine was already exempt as loopback.
