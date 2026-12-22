# 2145 — Run on → Cloud uses a workspace where new ones open now (libraos/core#2145, libraos/core#2146)

Settings → Workspaces decides where new workspaces open: LibraOS Cloud, or the person's own gateway. Run on → Cloud took the workspace last used, else the only one, else the one named `cloud`, wherever it was opened. A person who set an own gateway had an older LibraOS Cloud workspace woken and billed, and the thread didn't use their gateway.

Cloud now picks only among the workspaces this computer can reach in the place where new ones open, in the same order as before. With none there it opens one there. LibraOS Engine says where that is (`workspace defaults --json`: `provider` `cloud`, left out for a gateway), and the server passes it on as `provider`. The credential alone doesn't say it: LibraOS Cloud with workspaces turned off and no gateway key at all both read `none`. The rules, all in `cloudRun.logic.ts`:

- With an own gateway set, a workspace counts when its `ownGateway` has that gateway's origin. An `origin` of null counts too: Engine's list names no address, except in the problem it gives a workspace whose gateway is no longer the one set, which the server reads. Engine also never sends a key to a gateway a workspace wasn't opened on, so a wrong match is refused, not billed.
- The new workspace is named `cloud`, else `cloud-2` and so on while the name is another place's or belongs to one this computer holds no key for. That one is never woken, reused, renamed or removed. A Retry after a half-finished open finds the workspace by the same name instead of opening another.
- The last used workspace is kept for LibraOS Cloud (`workspace`, as before) and for each gateway by origin (`gatewayWorkspaces`), in the same `libraos:run-on-cloud:v1`. A value from an earlier build decodes, and its `workspace` counts only where that workspace is.
- When Engine doesn't say where new ones open, or has nothing to open one with (a gateway key it can't read looks the same), the Send stops with the reason before anything is woken or opened. The draft stays, and Retry asks again.

The machine that reads **Cloud** follows the same rule, in the Run on menu and everywhere else, from the same two reads of Engine (made only by an app with a workspace connected as a machine). Until Engine has answered, the label stays on the machine it was on, but choosing Cloud runs the steps, which ask Engine, instead of selecting that machine. Waking a thread's own workspace is unchanged: a thread stays on the machine it is on.

On an own gateway the spending limit counts model use as well as machine time. The New cloud workspace form and the Run on Cloud dialog say so, only there. The default amounts are the same.

Ours (no upstream counterpart):

- `packages/contracts/src/agentd.ts` — `provider` on the workspace defaults.
- `apps/server/src/agentd/agentdWorkspaces.ts` (+ test) — reads it, and the gateway of a workspace that isn't on the one set now.
- `apps/web/src/components/agentd/cloudRun.logic.ts` (+ test), `cloudRun.ts` — the place, the pick, the name and the memory; the stop when the place isn't known.
- `apps/web/src/components/agentd/cloudMachines.logic.ts` (+ test), `cloudMachines.ts`, `runOnEntries.ts` (+ browser test) — which machine is Cloud, and whether choosing it can select it.
- `apps/web/src/lib/agentdEnvironment.ts` — Engine's atoms, moved out of `agentdState.ts` so the environments' labels can read them without an import cycle.
- `apps/web/src/components/agentd/CloudRunConfirm.tsx`, `AgentdPageWorkspaces.tsx` (+ browser test) — the limit's sentence.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx` — an own gateway beside a remembered LibraOS Cloud workspace, and the place not said.
- `docs/user/workspaces.md` — where Cloud runs, and what the limit counts.

Upstream files changed:

- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx` — its fake LibraOS Engine says new workspaces open on LibraOS Cloud.
- `apps/web/src/i18n/translations/*.json` — the new copy, in every language.
