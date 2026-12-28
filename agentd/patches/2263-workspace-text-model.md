# 2263: text the app writes by itself stays on a workspace's own gateway

In a cloud workspace that runs its models through the team's gateway, chat titles, commit messages, pull request texts and other generated text went to OpenCode's public free model (libraos/core#2263). The built-in text model is Codex, which nobody is signed in to there, and the fallback tried every agent's default instance first. OpenCode needs no sign-in, so it won over the gateway's agents. Its calls then timed out, so titles stayed raw.

What a reader of the code would not guess:

- **OpenCode's public models (`opencode/*`, `opencode-go/*`) are never an automatic choice, on any machine.** The rule is in `fallbackTextGenerationModelSelection`, which the settings, the project settings and the text service share. It holds for a thread default too: picking such a model for chats is not picking it for diffs. A person's own choice of one as the text model stands.
- **In such a workspace every automatic choice comes from one list, `workspaceTextModels`.** The text service, the project settings, the server settings and the workspace's own choice all read it, so none of them reaches the person's own Codex because it happens to be signed in. With none of the gateway's agents ready, nothing is asked.
- **A hidden default is never replaced by an OpenCode public model either.** The workflow step or scheduled task that would start on it asks for a model instead.
- **A signed-out agent is not asked when nothing else can write.** It would post the text to its maker before being refused. The title stays raw instead.
- **The workspace's text model is chosen at the start of each look at the gateway**, before LibraOS Engine or the gateway answer, so a workspace from an earlier version gets it as its server starts.
- **Settings can't tell the built-in text model from the same one picked by hand**, since they store neither. `agentd/workspace-text-model` in the state folder keeps what was chosen here: the built-in one gives way once, and stands when the person picks it after that.
- **A workspace is known by its gateway's agents** (`gw-workspace-*`). Only there do pickers leave out agents nobody set up. An agent with an entry in the settings, or a sign-in, stays, and so does the agent of a started chat.
- **OpenCode reports itself signed in with only its free models.** `auth.anonymous` tells the two apart: signed out, it lists nothing but its own models that cost nothing.

Ours (no upstream counterpart):

- `apps/server/src/agentd/WorkspaceModelGateway.ts` (+ test): the workspace's text model.
- `packages/shared/src/workspaceTextModels.ts`: the gateway's models that may write text unasked, best first.
- `packages/contracts/src/customGateway.ts` (+ test): `isAgentOffered`.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/contracts/src/model.ts`: `isOpenCodePublicModel`.
- `packages/contracts/src/server.ts`: `auth.anonymous` on a provider.
- `packages/provider-opencode/src/server/status.ts` (+ test): sets it, for OpenCode 1 and 2.
- `packages/shared/src/serverSettings.ts` (+ test): the fallback's rule, and the workspace's list in it.
- `packages/shared/src/projectSettings.test.ts`: a project that turns the gateway's Claude off.
- `packages/shared/package.json`: exports `workspaceTextModels`.
- `apps/server/src/serverSettings.ts` (+ test): removing the agent chosen for text in such a workspace goes back to the gateway, not to Codex.
- `apps/server/src/textGeneration/TextGeneration.ts` (+ test): a gateway's agent is taken only with a model it lists, a signed-out agent is not asked, and nothing is when none of a workspace's gateway agents is ready.
- `packages/client-runtime/src/providerInstanceSettings.ts` (+ test): Settings doesn't show OpenCode as the text model unless it was chosen (test in `apps/web/src/modelSelection.test.ts`), and turning off the text agent in such a workspace doesn't choose Codex.
- `packages/shared/src/listedModels.ts`: the first listed model is one the picker offers, and never a public OpenCode one (test in `packages/client-runtime/src/scheduledTaskModel.test.ts`).
- `apps/web/src/providerInstances.ts`, `apps/web/src/components/chat/ModelPickerContent.tsx`, `ChatComposer.tsx` (+ picker browser test): the picker and model mentions.
- `apps/mobile/src/lib/modelOptions.ts`, `apps/mobile-nitro/src/features/modelPicker/modelOptions.ts` (+ tests): the same on both mobile apps.
- `docs/user/text-generation.md`.
