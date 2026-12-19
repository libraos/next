# iOS launch no longer waits on ActivityKit when signed out

- `apps/mobile/src/features/agent-awareness/remoteRegistration.ts`: end local Live Activities only on a real sign-out, not when a launch starts signed out.
- `apps/mobile/src/features/agent-awareness/remoteRegistration.test.ts`: a signed-out launch makes no ActivityKit call.

A signed-out start reaches `setAgentAwarenessRelayTokenProvider(null)` before the first render: at module load when the build has no cloud config, and again when the LibraOS account reads as signed out. It used to list and dismiss Live Activities there, which expo-widgets does with a synchronous ActivityKit call on the JS thread. On the iOS UI test runs 194 and 208 the simulator's `liveactivitiesd` stopped answering early in the first flow (its APNs traffic ends at 20:25:24 in run 208; the passing run 207 logs 1221 such lines). The relaunched app's process then logs `Activated ActivityClient connection`, `liveactivitiesd` accepts the connection, and nothing else follows: the passing launch goes on to `Push tokens changed`, `Fetched descriptors for content states`, widget reloads and more keychain reads. JS stayed blocked, so React Native never rendered and the screen stayed black.

Activities from an earlier signed-in session that this process never saw are left to ActivityKit, which ends them after eight hours. Signed-in starts still list activities on the JS thread; moving expo-widgets' `getInstances` and `dismissEnded` to an async function on their own queue would end that wait too.
