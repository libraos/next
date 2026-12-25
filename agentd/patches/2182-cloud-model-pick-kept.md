# 2182: a picked Cloud model stays while its agent loads

libraos/core#2182: after a reconnect a workspace lists its agents before it has loaded them. The composer took a model whose agent was listed but not loaded for one it could replace, so a chat picked for GPT-6.3 Astra showed and ran Fable 5.2.

What a reader of the code would not guess:

- An agent that is listed as unavailable counts as missing for a picked model, on every machine: the pick stays shown, and Send waits or says why.
- A gateway's model that is only shown, as the one last used, is held the same way.
- A model last used that this computer has no equivalent of is shown and sent as it was. The gateway confirms it once the workspace is awake, or the message stays in the box with the reason.
- The workspace's list refuses a model only while the workspace is connected, also for a chat that is already on it.
- `modelAgents` decides which agent runs a gateway's model, also when another agent still lists it, and before an agent lists any.
- When the wait for the workspace's models ends with an agent still loading, the message goes back to the box, and the gateway is asked again as it goes out: an answer from before that agent loaded refuses nothing.
- A queued Send reads whether its agent has loaded from the machine its draft is on. That is the destination: a chat that only goes to Cloud takes the Run on steps, and a draft moved meanwhile isn't sent.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/companyModel.logic.ts`, `companyModel.ts`, `useCompanyModels.ts`: what loads, what is refused, and the model last used.
- `apps/web/src/components/agentd/cloudSwitch.logic.ts` (+ test): which agent the gateway serves a model to.
- `apps/web/src/components/agentd/cloudRun.ts`, `cloudWake.ts`: a held Send checks again that its model's agent has loaded.
- `apps/web/src/components/agentd/useMissingProviderBanner.tsx`: names the model that isn't ready.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the sends, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/components/ChatView.logic.ts`: a picked model whose instance hasn't loaded gets no stand-in.
- `apps/web/src/components/ChatView.tsx`: Send waits for that model and says why.
- `apps/web/src/components/chat/useComposerProviderModel.ts`: the same for a gateway's shown model, and a missing model keeps its options.
- `apps/web/src/i18n/translations/de.json`: three new messages.
- `apps/web/src/i18n/translations/en.json`: three new messages.
- `apps/web/src/i18n/translations/es.json`: three new messages.
- `apps/web/src/i18n/translations/fr.json`: three new messages.
- `apps/web/src/i18n/translations/ja.json`: three new messages.
- `apps/web/src/i18n/translations/ko.json`: three new messages.
- `apps/web/src/i18n/translations/pl.json`: three new messages.
- `apps/web/src/i18n/translations/pt-BR.json`: three new messages.
- `apps/web/src/i18n/translations/ru.json`: three new messages.
- `apps/web/src/i18n/translations/sv.json`: three new messages.
- `apps/web/src/i18n/translations/zh.json`: three new messages.
