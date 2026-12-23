# 2179: the model shown for the company gateway is the one that runs

libraos/core#2179: a new chat for the company gateway showed this computer's LibraOS default and ran on the workspace's own default, the first Claude model its gateway lists. A LibraOS model picked for it was refused, though the gateway had the same one.

What a reader of the code would not guess:

- One rule says whether two agents' models are one: `cloudModelPlan` of Continue in Cloud (core#2172). A new chat's models go by it in both directions, so a pick also becomes the same LibraOS model when the chat goes back to this computer.
- The draft keeps the model as it was picked. What the composer shows is worked out from it at each draw (`useCompanyModels`), never written back: a write would count as an edit of a message that waits for its workspace, and stop it.
- The workspace's list is used as last read, also while the workspace sleeps. It refuses no model then: the Send wakes the workspace and checks.
- Nothing runs unseen. A default that was only shown and that the gateway lacks holds the message too, and the composer then shows the gateway's own default for the next Send.
- The default the workspace's server set is not used for a company account. It can't be told from one the person set in the workspace's Settings, and it was the first model listed, often the dearest. A default set for the project is used.
- "Last used" is kept with the account's Cloud limits (`libraos:run-on-cloud:v1`). A started chat counts only once the person picked its model, because an earlier version started chats on the gateway's first model.
- A model without a chosen effort goes out with the effort it was shown at, when the gateway would start it at another one.
- Whether a workspace is the company's is told by its gateway's address in its own settings.
- On a gateway the person set up, only the pick follows: a LibraOS model goes out as the same one there. Its default and its list are as in core#2138.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/companyModel.logic.ts`, `companyModel.ts`: the default, and what a Send's models go out as.
- `apps/web/src/components/agentd/useCompanyModels.ts`: what the composer lists and shows, and the model last used.
- `apps/web/src/components/agentd/cloudSwitch.logic.ts` (+ test): the effort, and a LibraOS model as the target.
- `apps/web/src/components/agentd/cloudRun.logic.ts`, `cloudRun.ts`, `cloudWake.ts`, `cloudGateway.tsx`: a Send through Run on, a wake, and a workspace that turns out to be on a gateway.
- `apps/web/src/components/agentd/cloudMachines.ts`: exports what each account keeps for Cloud.
- `apps/web/src/components/agentd/useMissingProviderBanner.tsx`: names the model the company gateway lacks.
- `apps/server/src/agentd/WorkspaceModelGateway.ts` (+ test): a workspace without a default takes LibraOS's own before the first one listed.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the sends, in the app.
- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx`: a missing model reads by its name.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/components/ChatView.tsx`: the composer's models come from `useCompanyModels`, and a Send notes its model.
- `apps/web/src/components/chat/ChatComposer.tsx`: takes the machine whose models are listed, and the model shown in place of the draft's.
- `apps/web/src/components/chat/useComposerProviderModel.ts`: that shown model.
- `apps/web/src/components/chat/useComposerSelection.ts`: the same, so that picking the draft's hidden model isn't taken for picking the shown one again.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: a model no agent here lists reads by its name, not its raw id.
- `apps/web/src/i18n/translations/*.json`: the copy, in every language.
