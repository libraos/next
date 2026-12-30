# The mobile launch splash and Welcome screen show the N

The iOS launch image and the signed-out Welcome artwork still carried upstream's mark. They now show
the LibraOS Next N from `assets/prod/app-icon.icon/Assets/text.svg` (dec-7b3f1941c9,
dec-3fc436f6b7), with the centre and height of the mark it replaces, so no code changes.
`agentd/scripts/regenerate-welcome-mark.mjs` (ours) renders all five images. If an upstream merge
brings new artwork, take upstream's images, check the geometry constants in the script and run it.
Run it on upstream's `welcome.jpg`, not on our output: each run encodes that JPEG again.

The dark artwork uses the icon's own colours. The light artwork uses darker blue and gold stops,
because the icon's pale gold has almost no contrast on white.

## Upstream files changed

- `apps/mobile/assets/welcome-motion/mark.png`: the N as the animated mark layer, dark.
- `apps/mobile/assets/welcome-motion/light/mark.png`: the N as the animated mark layer, light, in the
  darker colours.
- `apps/mobile/assets/splash/welcome-dark.png`: the N in the iOS launch image; it stays the exact
  first frame of the Welcome animation.
- `apps/mobile/assets/splash/welcome-light.png`: the same for the light launch image.
- `apps/mobile/assets/welcome.jpg`: the N in the still that `apps/mobile-nitro` shows when the layers
  do not load.
