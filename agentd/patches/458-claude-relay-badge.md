# 458 — Mark a Claude agent sent to a third-party endpoint

A Claude agent whose `ANTHROPIC_BASE_URL` is neither `api.anthropic.com` nor LibraOS Gateway was listed exactly like Anthropic's own API, though a relay can serve another model under a Claude name. Its models now carry a **Third-party** badge in the model picker, and its Settings card a **Third-party endpoint: host** badge; both explain where requests go on hover. The host comes from the `auth.endpoint` the server already reports for a custom endpoint, so the wire and the server are unchanged. The issue's authenticity probes (`count_tokens`, caching, signed thinking, header shape) and a "Suspected wrapper" verdict are not built yet: the badge states where requests go, not what answers.

Ours: `apps/web/src/components/agentd/claudeEndpoint.logic.ts`, `apps/web/src/components/agentd/claudeEndpoint.logic.test.ts`.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — Passes each Claude source's third-party host to its rows. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelListRow.tsx` — Shows the Third-party badge, with its host on hover. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Only the relay's model row carries the badge. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/settings/ProviderInstanceDetail.tsx` (upstream replaced `ProviderInstanceCard.tsx` in [the December 26 sync](sync-2026-12-26.md)) — Shows the Third-party endpoint badge in the detail header's status line. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The badge and hover copy, translated. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/providers-claude.md` — Says what the badge means and that it is not an authenticity check. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
