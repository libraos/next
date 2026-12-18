# A chat hand-off's outcome shows even when the turn loses Engine's answer

No upstream file changes.

Each attempt an agent's turn makes to hand work to LibraOS Engine (its `handoff_offer` tool, `tools_more` or a Code Mode script calling it, or `agentd handoff offer` in a shell) is followed on its own, also after the turn ends. A receipt naming a task links that task's card to the thread, a shell offer's too. An explicit `error:` from Engine is shown as a refusal with its reason. A killed, stopped or cut-off call, a transport failure included, is shown as not known yet. Next then looks for that attempt's task in Engine's list by the goal it asked for, never by folder or time alone, and shows the card when it appears. If no task appears within 30 minutes, it says so, and at no point does it invite a paid retry.
