# 428: the thread's task card offers Trust from the worker's note; one turn per task end

Follow-ups to cloud-first routing found in an end-to-end run.

- **Start problem.** While a task is offered, `agentd.task` carries `startProblem`: Engine's `worker_note`, else the last `dispatch failed` / `dispatch readiness` note in its history since the task was last taken. The card reads it before `note`, which a routing note can fill and so hid why the worker didn't start. A start problem shows **Not started** at once.
- **Trust this repository.** Shown for a start problem about trust, and for a failed **Retry** whose error is. It asks unless Claude Code trusts the checkout itself (`confirmTrust`), as a trusted parent folder may not cover the worker's worktree, then records the trust for the checkout and starts the task again. **Retry** alone still counts a parent's trust.
- **Starting.** For the first two minutes of an offer with no start problem, the card shows **Starting…** with no **Retry**.
- **GitHub copy.** For `github_not_ready`, Engine's `route_detail` code (`not_found`, `app_not_installed`), or an **Install App** link, says the GitHub App isn't installed on this repository.
- **Run tasks on.** The team-owner refusal is for Console's `owner_only` only; `missing_scope` says this sign-in can't change it (sign in again, or Console → Workers); any other refusal names its code.

## Upstream files changed

- `apps/web/src/i18n/translations/*.json`: the GitHub App copy in every language.
- `docs/user/workers.md`: Starting…, Trust this repository, and the sign-in that can't change Run tasks on.

Ours: `packages/contracts/src/agentd.ts` (`startProblem`, `confirmTrust`), `packages/shared/src/agentdHandoffOffer.ts` (`githubRefusal`, and test), `apps/server/src/agentd/agentdJson.ts`, `claudeTrust.ts`, `AgentdBridge.ts` (and tests), `apps/server/src/gateway/gatewayCredits.ts` (and test), `apps/web/src/components/agentd/ThreadTaskCard.tsx` (and browser test), `threadTaskCard.logic.ts`, `cloudRouting.logic.ts` (and tests).
