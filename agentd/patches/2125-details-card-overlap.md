# core#2125 — Thread details card over a No project chat's composer

In 0.9.1, a chat (a thread or draft in the scratch project, shown as "No project") showed the thread details card inline at the top right. Its composer, centred in a new chat and docked at the bottom in one with messages, ran under the card: at 1280×800 the card covered 148px of it, including the model chip and Send. The card also had no way to close it, because chats hide the thread-panel toggle and turn off its shortcut.

This was not upstream's bug. Upstream lays out every card it shows. The December 20 merge (`9ee6922146`) took upstream's rewritten `<ThreadDetailsPanel>` block and dropped the `showCodeSurfaces` gate from [#81](81-chat-code-tabs.md) around it. The canvas kept its own copy of the gate (`threadRef={showCodeSurfaces ? detailsCardThread : null}`), so in a chat it planned for no card, reserved no lane beside it, and still placed the card inline. Putting the gate back gives chats no details card, as before 0.9.1. A project session keeps its card and the lane beside it.

Upstream files changed:

- `apps/web/src/components/ChatView.tsx` — Puts the `showCodeSurfaces` gate back around `<ThreadDetailsPanel>`; the block moves two spaces in.

Ours (no upstream counterpart):

- `apps/web/src/components/ChatView.chatPanels.browser.test.tsx` — Loads the app CSS. A chat shows no details card and a project session shows one. Also new: at 1024×700, 1280×800 and 1440×900, the hero and docked composers of a chat and of a project session stay out of an inline card's column, and nothing covers their buttons.

Web and Electron share this UI on every platform and connection mode. The native mobile apps have no details card and are unchanged.
