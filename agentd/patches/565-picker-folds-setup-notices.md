# 565 — The model picker folds its setup notices

Agents that are not installed or set up (and gateway agents missing on this computer, and models that need a newer CLI) each added a notice under the model list, which took much of the picker's height and could not be hidden. The notices now fold into one "N setup notices" row under the list. Opening it shows them with their setup, install and settings actions; the choice is remembered per environment with the picker's other open sections. They start open only when no model is listed, since then they explain why.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — Setup, missing-agent and update-required notices sit behind one toggle row, remembered through `components/agentd/modelPickerExpansion.ts`.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Notices start folded, open and close, stay open on the next open, and still open provider setup; the missing-agent test opens them first.
- `apps/web/src/i18n/translations/*.json` — The toggle row's label.
- `apps/web/src/components/WorktreeBaseBranchPicker.browser.test.tsx` — Waits for the picker's callback after the keys, which failed this change's merge check on a loaded host.
