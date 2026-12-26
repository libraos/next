# #883 — Live Activity and widget show the Next "N", not the T3 mark

- `apps/mobile/assets/widget/NextMark.svg` (was `T3Mark.svg`) — the app icon's N in one template fill.
- `apps/mobile/plugins/withWidgetLogoAsset.cjs` — copy `NextMark.svg` into a `NextMark.imageset`.
- `apps/mobile/src/widgets/AgentActivity.tsx` — Live Activity draws `NextMark` in a square frame.
- `apps/mobile/src/widgets/AgentActivityWidget.tsx` — widget draws `NextMark` in a square frame.
- `apps/mobile-nitro/ios/ReactNitroWidgets/Assets.xcassets/NextMark.imageset/` (was `T3Mark.imageset`) — the same N for the Nitro widget target.
- `apps/mobile-nitro/ios/ReactNitroWidgets/WidgetModels.swift` — `NextMarkLogo` draws `NextMark` in a square frame.
- `apps/mobile-nitro/ios/ReactNitroWidgets/AgentActivityLiveActivity.swift` — use `NextMarkLogo`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile-nitro/ios/ReactNitroWidgets/AgentActivityWidget.swift` — use `NextMarkLogo`.

The mark is `assets/prod/app-icon.icon/Assets/text.svg` without its gradients. The T3 glyphs filled 0.77 of their frame's height and the N fills all of its square, so each logo frame is 0.77 of the height callers pass: the N stands as tall as the T3 glyphs did, at the label's cap height.
