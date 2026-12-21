# Model picker: agent rail, clean rows and an effort footer

The web model picker put every agent's models in one list, each row carrying its source, billing
badge, star and shortcut, and the composer showed reasoning effort as a column of radio rows. The
redesign makes the popup read in three parts: a full-width "Search all models and agents..." bar on
top, a rail of agent icons on the left, and the open agent's models as clean rows — the name, a
check on the selected one, and the star and jump key only on hover. Search spans every agent at once
and only then do rows draw their agent's icon. Gateways get tabs of their own: the LibraOS Gateway
leads the rail, there even before sign-in (its tab then offers sign-in) whenever a managed profile
allows any of its agents, Antigravity included (`LIBRAOS_GATEWAY_DRIVERS`), and a Cloud workspace
that lists this computer's Gateway agents while it gets its own key reads this computer's sign-in,
not its own; then the agents — Claude Code, Codex, OpenCode, Pi and the rest, each tab holding only
the person's own sign-ins — then, under a line, each gateway the person added, drawn by its initial.
A gateway's tab has one row per model whichever agents list it (opencode and Pi prefix the gateway's
provider id, which is dropped; the LibraOS Gateway's Claude Code and Codex list their own maker's
models both bare and by full id, the only place a bare name is an alias), under its maker's heading.
Two ids one agent lists stay two rows, so a custom gateway's `gpt-4o` and `openai/gpt-4o` are both
offered, and a bare id the catalog gives no maker gets one row above the headings, never a maker
guessed from its agent. The row runs on the exact model and agent in use or chosen beside it (a
second model on Pi shows on Pi), else on its maker's agent (Claude Code for Anthropic, Codex for
OpenAI, else OpenCode, Pi, then Codex, Claude Code last) that selecting would accept (installed,
allowed in every selected environment, usable by the account; with none, the first, which says why),
never on whichever agent the thread happens to use; its agent's icon sits at the row's end at rest,
and pointing at it offers the gateway's agents as icon buttons, which fit beside the name at phone
width; one a selected environment blocks is disabled, in a wrapper that takes the press (the
disabled button takes no pointer, so it would reach the row) and shows the reason, and Shift with a
button adds the model on that agent to the models chosen, as Shift with the row does. Each agent
keeps its own slug for the request, and only opencode and Pi have the gateway's provider id taken
off theirs, so a custom Codex id that starts with it stays its own model. Favorites lead their own
tab, not the whole list: a tab is who pays, so a model starred on one sign-in or gateway is not
starred on another; a gateway's model starred on any of its agents stays starred whichever agent
runs it. Search matches every agent and id a row merged, and a hit shows the row on the agent the
query named ("Pi Gemini"); a hit on an agent that can't be picked shows the row where the tab runs
it unless the query named that agent: better there than on the row's own agent, so the gateway's
name all its agents share names none, and an agent's name of several words typed whole is one word
of the query ("Claude Code" is not "Claude" and a "Code" that starts "codex"). A source label and
chooser appear only when the agent has more than one source (past two sign-ins, or below `sm`, the
chooser names each by its initials, so every one stays in reach), and a billing badge only then,
when the route is metered or a gateway key, or on every row of a gateway's tab. An agent whose
models need a newer CLI heads its list with "Requires {Codex CLI} {version}+" and an **Update**
button (or **Settings** when it cannot update here), with those models greyed out under it; several
sign-ins' notices scroll, so a row the agent can run stays in view below them. The setup notices
main folds into one row (#565) fold there too, but only the open tab's, and start open on a tab that
lists no model. The composer picker's footer replaces the effort column: the level's short label
("Med"), a dotted slider over the agent's levels (weakest first by a known rank, so either listing
order works; a value it does not offer selects no level), and outlined **Ultracode** and **Fast**
toggles; other options become compact chips and the permissions menu an icon. The footer keeps the
list's width and wraps Ultracode, Fast and permissions to a second row on a narrow screen; an
unavailable model's footer lists its last options read-only. The undocked popup takes one height for
every tab, measured from each tab's own layout (rows, maker headings, folds, sections and notices)
and the LibraOS sign-in as it wraps in the language and width in use (laid out unseen on the other
tabs), so switching tabs never moves its edge. Keyboard paths stay: ArrowLeft from the start of the
search enters the rail, ArrowRight leaves it, and list navigation, Cmd+1..9 jumps and the
composer.effort / composer.mode shortcuts keep working.

Ours: `apps/web/src/components/agentd/ModelPickerAgentRail.tsx`,
`apps/web/src/components/agentd/ModelPickerEffortSlider.tsx`,
`apps/web/src/components/agentd/ModelPickerUpdateNotice.tsx`,
`apps/web/src/components/agentd/modelPickerGateway.ts`, `LIBRAOS_GATEWAY_DRIVERS` in
`packages/contracts/src/libraosGateway.ts`, the Gateway sign-in that adds only the agents a
managed profile allows in `apps/server/src/gateway/LibraosGateway.ts` (+ test; see
[901](901-antigravity-libraos.md)), and this note.

## Upstream files changed

- `apps/web/src/components/ui/combobox.tsx` — `ComboboxSearchInput` gains a `bar` variant (full-width, taller, named by its placeholder and showing `pending` like the inset one) and `ComboboxItem` a `flush` variant for the picker's plain rows and a `heading` variant for a gateway tab's maker headings.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — The rail and per-agent tabs: rows group by agent, gateways by model id and maker in tabs of their own (each row on its maker's agent, or the agent a selection chose), favorites per tab, search spans all agents and every agent of a gateway row (a hit on a missing agent the query did not name shows the runnable one), notices scope to the open tab and fold behind main's one row, the update headers lead their list and scroll above a list that keeps a row, a source's disabled reason reaches its button and Shift its pick, a row runs on an agent selecting accepts, search tells an agent's whole name from the gateway's shared one, the Gateway's tab follows the contracts' Gateway drivers and a Cloud workspace's borrowed sign-in, and one height measured from every tab's layout (the folded row, or the open notices) and the sign-in's rendered height.
- `apps/web/src/components/chat/ModelListRow.tsx` — Rows rest as the name plus a trailing check; the agent icon only while searching, or at the row's end in a gateway's tab; source, chooser, star and jump key on hover or with several sources, a gateway's agents as icon buttons and more than two sign-ins (or any below `sm`) by initials, Shift passed with the pick, a blocked one in a wrapper that takes the press and shows why; a gateway's tab leaves out the maker its heading names. The search icon takes upstream's compact logo and account initials, and the moved star still lets Escape close the picker.
- `apps/web/src/components/chat/ProviderModelPicker.tsx` — Docked means a footer is given, at the list's width and no wider than the positioner's available width, so the popup and its list settle inside a 360 px window; the effort column and `DockedPickerContext` are gone, and `focusEffort` points at the footer's slider.
- `apps/web/src/components/chat/ComposerModelEffort.tsx` — The footer row: short effort label, the dotted slider over ranked levels, outlined Ultracode and Fast toggles, chips for other options, permissions as an icon menu; it wraps when narrow, and shows an unavailable model's options read-only. Upstream's bolt by service tier id (`serviceTierSpeed`) drives the Fast toggle and speed menu, and also picks the toggle's two tiers, never the tier the server marks default, so a configured Fast still reads Fast; two tiers with no fast one, or no standard one, stay a menu. An Ultrathink prompt sits past the slider's last level, so End or Max still removes it. The toggles show pressed in contrast themes through `Toggle`, so the removed segments' forced-colors classes are not carried.
- `apps/web/src/components/chat/ComposerControlsBar.tsx` — Drops the effort column prop.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Rows no longer merge across agents; the rail and its order, gateway tabs by maker, a gateway model on its maker's agent across all four LibraOS agents' slugs, every agent pressable on hover at 1024 and 360 px, distinct custom-gateway ids, no invented maker, gateway favorites and agent search, one height across tabs, sign-in before LibraOS and whole in German at 360 px, per-tab badges and the thinner rows; an id search past a missing agent, Shift with an agent's button, a second model's agent kept after a search, a runnable row under two update notices, Gateway sign-in under an Antigravity-only profile, a blocked agent disabled, pressed at its centre (docked and not) without a pick and hovered for its reason, a model blocked on its maker's agent run on the next one or shown blocked, searches naming the Gateway or Claude Code whole with and without Claude Code installed, every one of several sign-ins pressable at 1024 and 360 px, and a custom Codex id with the gateway's prefix. Main's folded-notices test puts its unready sign-ins under the open agent, the missing-agent test opens the folded row, and the test registry hands the settings atom its config so favorites reach the picker.
- `packages/client-runtime/src/modelSearch.ts` (+ test) — `modelPickerAgentPhrases`: an agent's name of several words, typed whole, is one query token, so "Claude Code Opus" does not match Codex by its "Code"; ranking tokenizes the query once.
- `apps/web/src/components/chat/ProviderModelPicker.composition.browser.test.tsx` — The search bar's new placeholder.
- `apps/web/src/components/chat/ComposerModelEffort.browser.test.tsx` — The footer slider and toggles in place of the column, level order, no level for a value not offered, focus kept on a level with a cost note, read-only options of an unavailable model, Codex's Fast found by id with either tier configured, Ultrathink to Max by End and by pointer, and every control inside the popup at 360 px, measured once the popup settles, with the popup and list inside the window. Upstream's pop-out keyboard test runs on the slider, and the speed tests keep the helpers the 2026-12-20 sync dropped.
- `apps/web/src/components/ChatView.handoffCompaction.browser.test.tsx` — The search bar's new placeholder.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx` — Codex's Cloud sign-in note shows in Codex's tab, so the test presses Codex in the rail before looking for it; a machine without the Gateway's agents reads signed out, and the picker asks no sign-in while it gets its key.
- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx` — The picker opens on the agent in use, so picking Fable or GPT-5.5 presses its agent in the rail first.
- `apps/web/src/lib/libraosGatewayState.ts` — Unchanged since the merge with main: pressing an agent hung the page as the status refreshed in its own listener, and main's `refreshTrigger` fix (e8dde930b9) replaced the branch's once-per-check guard.
- `apps/web/src/i18n/translations/en.json` — The new picker, footer and Gateway sign-in copy.
- `apps/web/src/i18n/translations/de.json` — The same in German.
- `apps/web/src/i18n/translations/es.json` — The same in Spanish.
- `apps/web/src/i18n/translations/fr.json` — The same in French.
- `apps/web/src/i18n/translations/ja.json` — The same in Japanese.
- `apps/web/src/i18n/translations/ko.json` — The same in Korean.
- `apps/web/src/i18n/translations/pl.json` — The same in Polish.
- `apps/web/src/i18n/translations/pt-BR.json` — The same in Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json` — The same in Russian.
- `apps/web/src/i18n/translations/sv.json` — The same in Swedish.
- `apps/web/src/i18n/translations/zh.json` — The same in Chinese.
