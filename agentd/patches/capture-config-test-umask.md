# SnapShot config test under umask 077

- `apps/desktop/src/snapShot/CaptureShortcutConfig.test.ts`: chmod the fixture to 0640 after writing it, since a `mode` passed to `writeFile` is masked by a umask of 077 and the mode-preservation assertion then failed.
