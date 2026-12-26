# 2170: a cloud workspace without a Git name and email isn't "Setup failed"

libraos/core#2170: a workspace opened for a No project chat has no checkout, so no Git identity, and LibraOS Engine's required `git` check fails there for good. The sidebar said **Cloud · Setup failed** in red while every chat worked.

When that is the only check with status `fail` on a Cloud workspace, readiness is now `setup-required` with `missing: "git-identity"`: the row reads **Optional** with the neutral dot, and the panel says in one line that background workers there need a Git name and email and chats don't. **Hand to a worker** on that machine still starts nothing until they are set, and says so with the same line. Any other failing check, this one beside another (even one the default worker doesn't need), this computer and other machines read as before.

**Engine gives only text for this.** Its `git` check has the same id, status and shape for no git and for no identity (`checkGit` in Engine's `doctor.go`, v0.1.41 and main on 2026-12-23), so the app matches the start of the detail, `git has no user.name` or `git has no user.email`, in one place (`NO_GIT_IDENTITY`). If Engine rewords it, the row goes back to **Setup failed**. A code in the check's `fields` (such as the missing keys) would replace the match; `AgentdDoctorJson` and `AgentdDoctorCheck` don't carry `fields` yet. A git that is too old is `optional` in Engine, never a failure.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/agentdVisibility.logic.ts` (+ test): `onlyGitIdentityMissing`, and the readiness on a Cloud workspace.
- `apps/web/src/components/agentd/WorkerReadiness.tsx`: the line.
- `apps/web/src/components/agentd/AgentdIndicator.tsx` (+ browser test): the row, and **This machine** no longer names the check.
- `apps/web/src/components/agentd/taskPlan.tsx`: Hand to a worker names the Git name and email as what is still needed.
- `apps/web/src/components/agentd/StartTaskDialog.browser.test.tsx`: that Start stays off.
- `docs/user/workers.md`, `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json`: one new message in every locale.
