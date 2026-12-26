# 578 Flag a check its local worker can't run

A task drafted to run on this machine flags its check beside the field, before Start, when the
check's first program isn't on the PATH the worker inherits or is a path that isn't executable. The
server runs Engine's own check lookup (`dispatchCheckCommand`: `command -v` with the service PATH
Engine adds) in `apps/server/src/agentd/checkProgram.ts`, since Engine has no read-only probe for
it. Engine's refusal at Start is still read and remembered for anything the probe can't answer
(Windows, a probe that failed). The flag offers Edit check and Start without a check, keeps the
draft, and folds Engine's full message, PATH included, into details. Workspace and cloud tasks are
not probed: their worker runs elsewhere. Mobile has no task-draft Start, so it is unchanged.

New files: `apps/server/src/agentd/checkProgram.ts`, `apps/server/src/agentd/checkProgram.test.ts`.

- `packages/contracts/src/agentd.ts` — append the probe's input and answer (available, or why not), and `checkProgramName`, the program Engine looks up (empty for shell syntax), shared by server and web.
- `packages/contracts/src/rpc.ts` — register the probe RPC.
- `packages/client-runtime/src/state/agentd.ts` — append the probe's query atom family.
- `apps/server/src/auth/RpcAuthorization.ts` — the probe is a read, like the Git identity read.
- `apps/server/src/observability/RpcInstrumentation.ts` — attribute the probe to AgentD.
- `apps/server/src/ws.ts` — route the probe to the Engine bridge with the app's project folders, the only folders it probes.
- `apps/web/src/i18n/translations/*.json` — the flag's text in every language.
