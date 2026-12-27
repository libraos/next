# Side chats in a Chat-tab conversation

Follows `81-chat-code-tabs.md`. In a chat (a scratch-project conversation) `/side` and `/btw` started a side chat, sent its message and opened its tab, but the chat's panel showed only background tasks and files, so nothing appeared and each try left another side chat behind. A chat's panel now shows a side chat too; closing its tab closes the panel.

- `apps/web/src/components/ChatView.tsx` — a chat's panel shows an active side-chat (`thread`) surface; the panel's Add menu offers Side chat in a chat as the composer does; a chat and its side chats offer no tool-call diff, which would open the hidden diff surface and hide the side chat.
- `apps/web/src/lib/sideChatPane.ts` — `SideChatParentPanel.openToolDiff` may be absent, for a host that shows no diff.
- `apps/web/src/components/ChatView.chatPanels.browser.test.tsx` — `/btw` in a chat shows the side chat in the panel, and closing its tab closes the panel.

Web/Electron UI only, the same on Windows, macOS and Linux and for every provider (side chats fork the thread on the server). The native mobile app has no Chat / Code tabs and is unchanged.
