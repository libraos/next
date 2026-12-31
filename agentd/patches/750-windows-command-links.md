# 750: Windows command setup leaves a person's links alone

On Windows the app writes its launcher and the other command names as `.cmd` files. It wrote the other names in place, so a symlink a person made at one of them was written through. Now a name is the app's own only when it is a regular file that is exactly a launcher some version of the app wrote. A link, a folder or anything else stays, on Install, on Remove and at startup, and the desktop log names it; Settings also says so when the name is `lnext`. A launcher is written beside its name and renamed into place.

## Upstream files changed

- `apps/desktop/src/app/DesktopCliShim.ts`: tells the app's own launcher from anything else without following links, and publishes a launcher by rename.
- `apps/desktop/src/app/DesktopCliCommand.ts`: the Windows names use both; the state reports an `lnext.cmd` that was left in place.
- `apps/desktop/src/app/DesktopCliCommand.test.ts`: links, a folder and an edited launcher stay; an earlier version's launcher is refreshed.
- `docs/user/install.md`: a name you already use is left as it is.
