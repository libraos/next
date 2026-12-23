# 2154 — Attach a file to a chat on a machine reached through the relay, on desktop and web (libraos/core#2154)

A relay address (`https://<host id>.relay.invalid/`) resolves only inside the app's relay transport, which covers fetch and WebSocket. The composer sent attachments with `XMLHttpRequest`, so on every cloud workspace, and any other computer reached through the LibraOS relay, the chip said "upload failed" at once and the message couldn't go out with the file. The phone already sent its uploads through the relay ([relay-attachments](relay-attachments.md)).

An upload to a relay address now goes through `relayFetch`, with the same cancel, status check, connection check after a failure, and messages. Every other address keeps `XMLHttpRequest`.

**When a relay upload ends on its own.** The rule is the direct upload's: five minutes in which nothing moves, not a limit on the whole upload. The tunnel's fetch reported nothing until the answer, so `onUploadProgress` now reports each time the host takes more of the file. That restarts the five minutes and moves the chip's progress. Two other limits would have cut off a slow upload that was still moving:

- The tunnel closes when the host leaves a ping unanswered for 10 seconds. On a slow link the ping waits behind the upload (up to 256 KB for each file), so the tunnel, and with it the whole connection, dropped in the middle. Anything the host sends in that time now counts as an answer. A host that sends nothing in that time is still given up on. The host answers for every 64 KB it takes, so a link slower than about 6 KB/s still loses the tunnel.
- The server inside gives a request five minutes in all, except an accepted upload over 50 MB. An accepted upload that came through the relay now has the same exception: it ends after five minutes without data. A workspace on an older build keeps the old limit until it is updated.

**Size.** The relay has no limit on a file's size. The composer allows up to 50 MB on any route that isn't direct, which holds here too. A larger file attached on a direct route that then drops to the relay is refused with the usual "exceeds the 50 MB attachment limit", because the relay needs the whole file in memory.

An upload the host refuses before it has taken the whole file now stops there; the rest used to be sent anyway.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/relay/relayUpload.ts` — the upload through the relay.
- `packages/relay-session/src/device.ts` (+ test), `mux.ts` — `onUploadProgress`, the ping rule, and the stop after an early answer. The phone uses this tunnel too, so it gets the last two.
- `packages/relay-session/src/testing.ts`, `package.json` — a relay with one computer behind it, in memory, for tests.

Upstream files changed:

- `apps/web/src/lib/attachmentUploadQueue.ts` — a relay address takes `uploadBytesThroughRelay`.
- `apps/web/src/lib/attachmentUploadQueue.test.ts` — uploads to a relay address over the real tunnel: bytes, type and progress, cancel, a refused status, a dropped tunnel, slow against stalled, and the size limit.
- `apps/server/src/http.ts` (+ test) — an accepted upload addressed to a relay address may take longer than Node's request limit.
