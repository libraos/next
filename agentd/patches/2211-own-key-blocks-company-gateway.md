# 2211: A gateway key of the person's own no longer blocks their company gateway without a word

An account on a company gateway couldn't use Cloud while LibraOS Engine held a gateway key the person had set by hand, and nothing said so. A Send on Cloud now names that key and offers the company gateway in its place, after one confirmation. **Settings → Workspaces** offers it too, also after **Remove key**, and finishing the sign-in there sets it.

What a reader of the code would not guess:

- **The yes is good for one try.** `agreed` in `companyGatewayKey.ts` is read once, by the next look. If LibraOS or Engine can't do it then, the person's key stays and they are asked again. A yes that waited could later replace a key they set after it.
- **Their key is replaced, not cleared first.** Engine's `credential set` takes the place of the old key in one step, and only once Console has given the company's. An outage in between leaves them the key they had.
- **The yes is for one key.** `company` without `replace` changes nothing on a key of the person's: it answers `held` with that key's gateway and the id of its last change in Engine's history. The app shows that one, and sends it back as `replace` once they confirm. A key saved after the question, in a terminal say, doesn't match: it stays, and they are asked about it. That holds up to the last read of the history, which `agentdWorkspaces.ts` makes right before Engine's set. The address alone can't tell, since both keys can be for the same gateway.
- **A key Engine is still saving is waited for.** Engine names a change in its history, as `pending`, before it makes it, and the id stays the same once it is made. Until then the key it holds can be the old one or the new one, so nobody is asked and nothing is set. A click in that moment says to try again. A sign-in tries again by itself. A change still pending after five minutes was cut short, and Engine never corrects its row. From then on the history counts as saying nothing, as below.
- **Without that history there is no yes.** A terminal user who isn't Engine's owner sees none, and it goes back 50 changes. The key then stays and the person is told to remove it first, which is their own act on whatever Engine holds.
- **For the app such an account is on no company gateway** (`state: "none"`, with `ownChoice`), so its new chats, terms and models stay as they were. Only a chat put on Cloud asks. A run target with `company: false` is the answer "on my own gateway", for that chat.
- **An approval for Cloud Workers counts as a sign-in**, when it is for the account connected here. That is what **Finish sign-in** asks for. The company's key comes back then as after a full sign-in, and a key of the person's own still stays.
- **On another team than the one this computer signed in with** no key can be got, and the app says to sign in with that team first.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts`, `agentd.ts`: `ownChoice` on the credits answer's `gateway`, and the `company` action.
- `apps/server/src/gateway/companyGatewayKey.ts`, `gatewayCredits.ts`, `LibraosGateway.ts` (+ test): the yes, and the finished sign-in.
- `apps/server/src/agentd/agentdWorkspaces.ts` (+ test), `AgentdBridge.ts`: Engine's own command never gets `company`, and an account's key is set only after the change it was judged by.
- `apps/web/src/components/agentd/CompanyOwnChoice.tsx`: the question, the button and why it failed.
- `apps/web/src/components/agentd/companyCloud.logic.ts` (+ test), `companyCloud.ts`, `cloudRun.logic.ts`, `cloudRun.ts`, `cloudSwitch.ts`, `runOnEntries.ts`, `useRunOnSend.tsx`: the Send that waits for the answer.
- `apps/web/src/components/agentd/AgentdWorkspaceSource.tsx` (+ browser test): the offer in Settings.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`: the sends, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json`: the new copy, in every language.
