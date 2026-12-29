# 1043: An Enterprise owner can turn off LibraOS models on the team's own computers

libraos/cloud#1043: the owner's switch in Console. With it off, LibraOS refuses the model calls of the team's LibraOS Next sign-ins with the existing 403 `model_use_on_gateway` and a sentence more, and answers `"gateway": {"localModels": false}` in `GET /v1/plans` and `GET /v1/credits`. The app explains it and leads to Cloud. LibraOS is the authority: nothing here enforces it. Absent, unreadable or `true` is allowed, and then nothing changes.

What a reader of the code would not guess:

- **It is read with the balance**, which the app already reads as the window gets the focus and after a sign-in. An open chat of this computer reads it again once a minute, since nothing else would tell it that the owner changed the switch: for a team on a company gateway always, for any other account only while the chat shows the notice. A refusal reads it at once. No Send asks.
- **`localModels` stands beside `gateway` in our contract**, not in it. LibraOS sends the switch to every Enterprise team, with `model_use_included: true` for one on no company gateway, and our `gateway` means a company gateway. Such a team gets the sentence, but no Cloud: LibraOS opens no workspace for it.
- **A stored "this computer" from before counts no more.** `RunOnChoice` keeps `modelsOff` with a choice made while they were off, which is the only one that holds a new chat here. A folder's "Run on this computer" is asked about again in the same way. A folder Cloud can't take goes to Cloud too, and its Send says why and offers both ways, as when the person picks Cloud for it.
- **A chat opened in a worktree of this computer stays here**, since its uncommitted work wouldn't go along. The notice offers **Run in Cloud**.
- **Nothing falls back to another account.** The model stays shown, can't be sent or picked, and the person picks one of their own. An agent's free models could otherwise take the chat unseen.
- **A refusal counts until a later read of the plan**, for the notice and for Send, which it holds with the text kept. `useLocalModelsOff` compares the two times, so an old refusal says nothing once the owner turned the models on again. A refusal without that sentence is core#2126's, and only makes the app read the plan.
- **The person's own gateway key (core#2211)** makes the account one on no company gateway. While the models are off its chats ask for Cloud all the same, and the existing question or its reason comes there.
- **Texts the app writes by itself** (`LibraosModelsHere` on the server): a LibraOS model isn't asked, another ready agent writes instead, and a title stays the person's words. A commit or a pull request the person asked for must not fail for it, so Git's own words name it. A refusal before the plan was read is followed by one more try with that known, never by a retry.
- **Continue in Cloud exists only in the desktop app, for its own computer.** A browser gets the notice without it. The phone apps, and a chat on another computer, show LibraOS's own message.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` (+ test): `localModels` on the credits, `isLibraosModelsOffRefusal`, the refusal's code.
- `apps/server/src/gateway/gatewayCredits.ts`, `LibraosGateway.ts` (+ tests), `libraosModelsHere.ts`: reading and keeping it.
- `apps/server/src/agentd/plainTexts.ts`: a commit and a pull request without a model.
- `apps/server/src/agentd/agentNotAllowedFailure.ts`: the code's name.
- `apps/web/src/components/agentd/localModels.ts`, `useLocalModelsOff.tsx`: the state, the notice and the picker's reason.
- `apps/web/src/components/agentd/cloudRun.logic.ts`, `cloudRun.ts`, `cloudSwitch.logic.ts`, `cloudSwitch.ts`, `RunOnMenu.tsx` (+ tests).
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the flows, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/server/src/textGeneration/TextGeneration.ts`: leaves LibraOS models out while they are off, and falls back for commits and pull requests.
- `apps/server/src/textGeneration/TextGeneration.test.ts`: tests of both.
- `apps/server/src/orchestration-v2/ThreadTitleRegenerationService.ts`: that refusal isn't retried.
- `apps/web/src/components/ChatView.tsx`: the notice, the refused run, and the sends held for it.
- `apps/web/src/components/chat/ChatComposer.tsx`: the notice and why it can't send, in place of core#2205's.
- `apps/web/test/fakeEnvironment.ts`: what a failed run said, and when it ended.
- `apps/web/src/i18n/translations/de.json`: two texts.
- `apps/web/src/i18n/translations/en.json`: two texts.
- `apps/web/src/i18n/translations/es.json`: two texts.
- `apps/web/src/i18n/translations/fr.json`: two texts.
- `apps/web/src/i18n/translations/ja.json`: two texts.
- `apps/web/src/i18n/translations/ko.json`: two texts.
- `apps/web/src/i18n/translations/pl.json`: two texts.
- `apps/web/src/i18n/translations/pt-BR.json`: two texts.
- `apps/web/src/i18n/translations/ru.json`: two texts.
- `apps/web/src/i18n/translations/sv.json`: two texts.
- `apps/web/src/i18n/translations/zh.json`: two texts.
- `docs/user/text-generation.md`: what names a commit and a pull request then.
