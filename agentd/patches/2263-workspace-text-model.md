# 2263: text the app writes by itself stays on a workspace's own gateway

In a cloud workspace that runs its models through the team's gateway, chat titles, commit messages, pull request texts and other generated text went to OpenCode's public free model (libraos/core#2263). The built-in text model is Codex, which nobody is signed in to there, and the fallback tried every agent's default instance first. OpenCode needs no sign-in, so it won over the gateway's agents. Its calls then timed out, so titles stayed raw.

What a reader of the code would not guess:

- **OpenCode's public models (`opencode/*`, `opencode-go/*`) are never an automatic choice, on any machine.** The rule is in `fallbackTextGenerationModelSelection`, which the settings, the project settings and the text service share. It holds for a thread default too: picking such a model for chats is not picking it for diffs. A person's own choice of one as the text model stands.
- **A signed-out agent is not asked when nothing else can write.** It would post the text to its maker before being refused. The title stays raw instead.
- **The workspace's text model is chosen at the start of each look at the gateway**, before LibraOS Engine or the gateway answer, so a workspace from an earlier version gets it as its server starts.
- **Settings can't tell the built-in text model from the same one picked by hand**, since they store neither. `agentd/workspace-text-model` in the state folder keeps what was chosen here: the built-in one gives way once, and stands when the person picks it after that.
- **A workspace is known by its gateway's agents** (`gw-workspace-*`). Only there do pickers leave out agents nobody set up. An agent with an entry in the settings, or a sign-in, stays, and so does the agent of a started chat.
- **OpenCode reports itself signed in with only its free models.** `auth.anonymous` tells the two apart: signed out, it lists nothing but its own models that cost nothing.

Ours (no upstream counterpart):

- `apps/server/src/agentd/WorkspaceModelGateway.ts` (+ test): the workspace's text model.
- `packages/contracts/src/customGateway.ts` (+ test): `isAgentOffered`.
- `docs/user/workspaces.md`.

Upstream files changed:

- `packages/contracts/src/model.ts`: `isOpenCodePublicModel`.
- `packages/contracts/src/server.ts`: `auth.anonymous` on a provider.
- `packages/provider-opencode/src/server/status.ts` (+ test): sets it, for OpenCode 1 and 2.
- `packages/shared/src/serverSettings.ts` (+ test): the fallback's rule.
- `apps/server/src/textGeneration/TextGeneration.ts` (+ test): a gateway's agent is taken only with a model it lists, and a signed-out agent is not asked.
- `packages/client-runtime/src/providerInstanceSettings.ts`: Settings doesn't show OpenCode as the text model unless it was chosen (test in `apps/web/src/modelSelection.test.ts`).
- `packages/shared/src/listedModels.ts`: the first listed model is one the picker offers (test in `packages/client-runtime/src/scheduledTaskModel.test.ts`).
- `apps/web/src/providerInstances.ts`, `apps/web/src/components/chat/ModelPickerContent.tsx`, `ChatComposer.tsx` (+ picker browser test): the picker and model mentions.
- `apps/mobile/src/lib/modelOptions.ts`, `apps/mobile-nitro/src/features/modelPicker/modelOptions.ts` (+ tests): the same on both mobile apps.
- `docs/user/text-generation.md`.
