# A chat hand-off's outcome shows even when the turn loses Engine's answer

No upstream file changes.

Each attempt an agent's turn makes to hand work to LibraOS Engine (its `handoff_offer` tool, `tools_more` or a Code Mode script calling it, or an `agentd handoff offer` command in a shell) is followed on its own, also after the turn ends, until its outcome is shown. Only Engine's own offer answer is a receipt, and it links that task's card, a shell offer's too. Only the offer tool's error result is a refusal, and not when it reads as the call's own timeout or lost connection; loading the tool through `tools_more names` is no attempt. Anything else, such as an exit code, a client error or a kill, shows as not known yet and never invites a retry. A late answer to the same call still links its card. Next never matches by goal, folder or time. With no answer after 30 minutes, the thread says none came, and that a task missing from Background tasks is no proof it failed.
