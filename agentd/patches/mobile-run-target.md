# Mobile: one "run on" chip beside a new thread's composer

- `apps/mobile/src/features/threads/DraftEnvironmentControl.tsx`: the machine control is a composer chip naming the machine, with an offline dot.
- `apps/mobile/src/features/threads/NewTaskDraftScreen.tsx`: the chip sits in the composer's controls at every height; the hero's "on Machine" link is gone, so there is one place to choose; the keyboard's host cycle skips machines that cannot be picked.
- `apps/mobile/src/features/threads/NewTaskContextPickerScreens.tsx`: the picker is titled Run on and lists offline machines dimmed with their state, not pickable.
- `apps/mobile/src/features/threads/new-task-flow-provider.tsx`: each listed machine carries its connection state and whether a thread can start there; switching to one that cannot is refused.
- `apps/mobile/src/features/threads/new-task-flow-provider.test.tsx`: an offline machine is listed but not picked; a connected one takes the draft.
- `apps/mobile/src/i18n/translations/*.json`: the picker's title and the offline row's hint.
