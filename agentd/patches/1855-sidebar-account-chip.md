# LibraOS account chip in the sidebar footer

- `apps/web/src/components/sidebar/SidebarChrome.tsx`: render `SidebarAccountChip` in the footer, between the LibraOS Engine row and the icon row, so the signed-in LibraOS account shows on every screen in Chat and Code.
- `apps/web/src/i18n/translations/*.json`: the chip's and its menu's copy (translated in zh; other locales hold the English seed).

The chip reads the same Gateway status, balance and plans as the Settings → Providers LibraOS card; it adds no endpoint. Its menu offers Account & credits (the card), Plans & billing (Console; only once the balance says the key is the owner's) and Settings. Since `workspace-source` the menu also has Sign out: it removes the key and remote access here and revokes nothing in LibraOS, so signing in again goes on with the same account. Switch account stays off it until core#1847.
