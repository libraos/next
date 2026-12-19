# Run on Cloud: Send wakes a saved workspace the app hasn't heard from since it started (libraos/core#2082, part of #2061)

After the app restarted while a Cloud workspace was saved, Send in its threads (and in a new thread on its project) stayed off with "This connection cannot change threads.", though the banner said "Send a message or Wake". The composer read "no answer yet about what this connection may do" as "may not": the workspace's machine hasn't answered since the app started, so next#619's (core#2070) send-to-wake never ran. Only Wake worked.

Now, while the thread's machine is a saved, saving, waking or failed-to-wake Cloud workspace (the states in which Send wakes it), Send is off with that reason only when the machine's host has answered without the scope (`useEnvironmentScopeDenied`). Otherwise Send queues the message and wakes the workspace as in core#2070, and the queued message goes once the machine is back and its host has answered with the scope. A host that answers without it ends the wait: the message stays in the composer and Send says why. Any other machine, and a Cloud workspace that is up, keep today's behaviour.

A queued Send goes only where it was sent: a new thread moved to another machine or project in Run on meanwhile drops it, the text stays in the composer, and only a new Send goes to the new machine (`watchQueuedSend` in `cloudWake.ts`, ours), as Run on → Cloud does in `finishRunOn`. This holds through both waits a Send can queue for: the wake, and then the workspace's LibraOS models when the Send chose one it lacks (`cloudGateway.tsx`, ours, core#2078). Without that, a Send let through before the workspace's host answered went to the machine picked meanwhile once it could send there, and a move while the workspace got its models sent the message to the new machine when they arrived.

Tests: `ChatView.runOnCloud.browser.test.tsx` covers a saved workspace whose machine hasn't answered (Send on, queued, wake asked for, sent only once the host answers), one that answered without the scope (Send off with the reason, no wake), and a new thread moved to another machine while the workspace wakes, once it is back but before its host has answered, or while it gets the LibraOS model the Send chose (the queued Send is dropped; only a new Send goes to the other machine). `mountSavedThread` takes the machine and hooks for the session answers.

## Upstream files changed

- `apps/web/src/components/ChatView.tsx`: "cannot change threads" while Send wakes the machine only on the host's refusal; the held-send readiness waits for the host's answer.
- `apps/web/src/components/chat/ChatComposer.tsx`: a Send that wakes the machine is on, and goes through, before the host has answered; its refusal comes as `sendDisabledReason`.
