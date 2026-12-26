# The system folder dialog for projects on this computer

External drives and new folders were hard to reach in the in-app folder list.

- `apps/web/src/components/CommandPalette.tsx` — In the desktop app, New project → Choose folder and Add project → Local folder open the system folder dialog for this computer. Web, other machines and WSL keep the in-app list.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — Cover picking, cancelling and another machine.
- `docs/user/source-control.md` — Say which folder dialog opens where.
