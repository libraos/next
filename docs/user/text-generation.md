# Generated text

LibraOS Next uses your configured coding agents for thread titles, commit messages and other generated text. You can also add a model API under **Settings → Providers → Text generators** (OpenAI, OpenRouter, Anthropic, or a custom OpenAI-compatible service) to write this short text without starting a coding agent; its API key is stored on that environment.

Choose an agent or text generator in Settings for each supported text task. The agent runs on the selected environment, using its own account or configured gateway. Review guides also use a coding agent with access to the checkout.

If the agent you chose can't be used, for example because it is signed out, another one that is ready writes the text. OpenCode's own hosted models (`opencode/…` and `opencode-go/…`) are never used this way, only when you choose one yourself. With no other agent ready, a chat keeps your first message as its title. If your team's owner turned off LibraOS models on this computer and no other agent is ready, a commit is named by its files and a pull request by its first commit. In the same way, a switch for a separate model, such as **Use a separate source control writer model**, waits for you to choose one when only such a model is left.
