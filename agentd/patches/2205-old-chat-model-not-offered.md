# 2205: an old chat whose model the plan took from its agent says so, and doesn't send

libraos/core#2205: after a team moved to Enterprise, a Pi chat on a GPT or Claude model sent its message and failed with "The provider could not start this turn". The picker already said **Unavailable**. Now the chat doesn't send, the message stays in the box, and a notice names the model and the agent, with **Continue in Cloud** when the chat can go there and **Choose model**.

What a reader of the code would not guess:

- The state is the picker's own **Unavailable** row (`getAppModelOptionsForInstance`). `modelNotOffered` adds only when to believe it.
- Only an agent on LibraOS is held back. Its list is the plan's word. An agent on the person's own keys can run a model it doesn't list for the whole machine, such as one from a project's own Pi settings, so it sends as before, with the badge.
- `ready` doesn't mean that Pi's list was read: Pi also reports it, without a sign-in state, when it could not list its models. Codex can report the same on a gateway, but there `ready` does mean a read list.
- A server's refusal shows the same notice but blocks nothing, since the list still has the model and the next try may go through. Pi's own refusal now has a code, `model_not_offered`, and plain words for every client; the Gateway's `agent_not_allowed` had both.
- A new draft keeps its block of cloud#909 (`useEnterpriseDraftModelBlock`).

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/modelNotOffered.logic.ts` (+ test), `useModelNotOffered.tsx`: the rule and the notice.
- `apps/web/src/components/agentd/cloudSwitch.logic.ts`: exports the agent's name.
- `packages/contracts/src/libraosGateway.ts`, `apps/server/src/agentd/agentNotAllowedFailure.ts`: the two codes.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the notice and the sends, in the app.
- `docs/user/welcome-page.md`.

Upstream files changed:

- `apps/web/src/components/chat/ChatComposer.tsx`: the block joins the provider's send-block reason, and the notice joins the banners.
- `packages/provider-core/src/server/failure.ts` (+ test): Pi's "Model not found" gets its words and code.
- `apps/web/test/fakeEnvironment.ts`: a thread whose last run failed with a code.
- `apps/web/src/i18n/translations/*.json`: the notice, in every language.
