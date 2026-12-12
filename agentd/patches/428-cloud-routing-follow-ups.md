# 428: cloud-first routing follow-ups (after #407)

- **One task per Start.** An automatic Start sends Engine `new --idem KEY`, one key per task as written, so Start pressed again after a lost answer is answered with the first task: no second worker, push or cloud job. Sent only to an Engine whose `new --help` lists `--idem`; an older one goes without, as before.
- **A pending routed cloud offer.** When Engine placed an automatic task in Cloud Workers and didn't confirm it, the dialog and the drafted card follow it as an explicit cloud offer: no local **Retry**, which Engine refuses.
- **Continue on this machine.** Engine's `handoff continue` offers the new task. The app says it started only when Engine's answer says `started`; otherwise, or for an earlier continuation (`existing`), it says the task is offered.
- **Run on.** Where the dialog shows **Run on**, the unreachable and unread-origin messages say to set it to **This machine**, not to turn off **Run in the cloud** (still the older Engine's checkbox).
- **Task rows.** A cloud row names Engine's own states in words (`needs_attention`: Not submitted, `refused`: Refused). A routed local row whose details request fails still shows This machine and Engine's reason from the list row.
- **Chat panel.** The project's running tasks include a Cloud Worker's running job, which has no worker on this machine.
- **Allowance reason.** A route Console marks ineligible keeps Console's own money reason when it names one without its funding, so a used-up allowance shows its overage link, not a credits prompt.
- **A late allowance refusal.** When Engine keeps a task the preview placed in Cloud Workers here for money (another task used the allowance meanwhile), the dialog stays open on the started task with the allowance prompt. Closing the dialog with the prompt in view records the window, so it shows once per window.
- **Budget hint.** A credit-funded automatic task's hint names the account's suggested budget, not a plan.

## Upstream files changed

- `apps/web/src/components/chat/ThreadDetailsBackgroundTasks.tsx`: a running cloud job counts as running.
- `apps/web/src/i18n/translations/*.json`: the new messages in every language.
- `docs/user/workers.md`: Run on in place of Run in the cloud.
