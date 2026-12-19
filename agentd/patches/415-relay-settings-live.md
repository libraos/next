# 415: Settings → Relay follows the relay host live; no slow-request toast during sign-in approval

Issue #415. After turning on remote access and approving in the browser, the Connection row kept
saying "Not connected" until a reload: the page read the relay status once, and the relay host
records its state only on disk. The status query now rereads every 3 seconds while the page is
shown, and stops when it is not (`apps/web/src/lib/relayHostStatusQuery.ts`). A server push would
need a new subscription RPC; the page is rarely open and the read is a few small files.

The relay host also waited out its refused backoff (a minute) before it read the relay settings
again, so turning remote access off and on after a refusal kept showing "Not allowed". It now
rereads the settings during that wait, tries new ones at once and clears the refusal it recorded
for the old ones (`apps/server/src/agentd/relay/relayHost.ts`). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

`libraosGateway.signInWait` waits for the person to approve the device sign-in in the Console, so
it joins `sourceControl.signInWait` among the requests the slow-request toast does not track.

## Upstream files changed

- `apps/web/src/rpc/requestLatencyState.ts`: `libraosGateway.signInWait` is not tracked as slow. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/rpc/requestLatencyState.test.ts`: new; the sign-in wait raises no warning, another. The paths were removed in [the December 20 sync](sync-2026-12-20.md).
  request still does.
