# client-runtime tests get the root config's timeout

`packages/client-runtime` has its own test config, which left the default 5 s timeout. Its routing failover benchmark takes 2.4 to 2.9 s on a CI runner, so a busy one timed out and failed the full suite a release needs. The benchmark measures on a virtual clock, so a longer limit hides no regression.

## Upstream files changed

- `packages/client-runtime/vite.config.ts` — `testTimeout: 60_000`, as in the root config.
