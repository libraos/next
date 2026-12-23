# 2178: no trust notice in a Pi chat without a project, and no status line in a suggestion

libraos/core#2178, two things from a hand test.

**The notice.** Pi skips the resources of a folder nobody trusted, and `t3McpExtension` says so at the first turn. The folder of a chat without a project lies below the home folder, so Pi finds `~/.agents/skills` (where LibraOS Engine's setup puts its skills) above it, and every new Pi chat showed the notice. The server now marks the runtime policy of such a chat with `scratchFolder`, and the Pi adapter hands that to the extension as `T3_PI_SCRATCH_FOLDER`, which only silences the notice. Pi gets the same launch arguments as before, so it loads and trusts the same. `--no-approve` would have silenced it too, but it also overrides a folder the person did trust.

Both the chat and the folder count. A chat turned into a project keeps its folder and gets the notice, and so does a chat without a project that was moved to a folder the person chose.

**The suggestion.** The model that predicts the next message copies the status line agents are asked to end with ([204](204-auto-continuation.md)). `offerablePromptSuggestion`, which Claude, Codex, Pi and the ACP agents all go through, now drops it. No other agent makes suggestions.

Ours (no upstream counterpart):

- `apps/server/src/agentd/ScratchFolderPolicy.ts`: lays `scratchFolder` over the runtime policy.
- `packages/shared/src/orchestrationV2AutoContinuation.ts`: `withoutCopiedStatus`, beside the status line's own definition.

Upstream files changed:

- `packages/provider-core/src/server/ProviderAdapter.ts`: `scratchFolder` on the runtime policy.
- `packages/provider-core/src/server/promptSuggestion.ts` (+ test): cleans the suggestion before it is judged.
- `packages/provider-pi/src/server/adapter.ts` (+ test): passes `scratchFolder` to the launch.
- `packages/provider-pi/src/server/mcpInjection.ts` (+ test): sets the variable, and drops an inherited one.
- `packages/provider-pi/src/server/mcpExtensionSource.ts` (+ test): the notice stays quiet when it is set.
- `apps/server/src/orchestration-v2/runtimeLayer.ts` (+ test): the runtime policy goes through `ScratchFolderPolicy`.
