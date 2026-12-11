# /remote-control in the composer

`/remote-control`, `/remote-control off` and `/remote-control status` in a thread's `/` menu open
Remote control for the computer the thread runs on. It reads and switches the same relay state as
Settings → Phone: where this computer has no LibraOS relay, or LibraOS dropped it, it asks for the
LibraOS sign-in first and turns remote access on afterwards; otherwise it switches the relay on or
off. When remote access is on it shows the code a phone scans and a link (with its own code) that
opens this thread in the phone app. Our code is `apps/web/src/components/agentd/relay/`
(`RemoteControlDialog.tsx`, `remoteControl.logic.ts`).

## Upstream files changed

- `apps/web/src/composer-logic.ts`: the three commands join `ComposerSlashCommand`.
- `apps/web/src/components/chat/useComposerMenuItems.ts`: lists them in the `/` menu for a thread.
- `apps/web/src/components/chat/ChatComposer.tsx`: choosing one clears it and opens Remote control.
- `apps/web/src/components/CommandPalette.tsx`: mounts the Remote control dialog next to Start task.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx`: stubs the Remote control host, as it stubs Start task, since the test fakes every atom read.
