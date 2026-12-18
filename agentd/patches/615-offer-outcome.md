# A chat hand-off's outcome shows even when the turn loses Engine's answer

No upstream file changes.

When an agent's turn tries to hand work to LibraOS Engine (its `handoff_offer` tool, `tools_more` or a Code Mode script calling it, or `agentd handoff offer` in a shell) and the turn ends without a task card, the thread gets a notice on that turn: Engine's reason when it refused the last attempt, or that the outcome is unknown when the call was killed, stopped or never answered. Before writing it, Next reads Engine's record for tasks made from the thread's folder during the turn, and says whether one exists, so the person checks Background tasks before asking again instead of starting a second paid run.
