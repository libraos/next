# Following upstream

LibraOS Next is a fork of [T3 Code](https://github.com/pingdotgg/t3code) (`pingdotgg/t3code`, MIT). We forked at `f5f8c8d1` and keep merging upstream, so most fixes and features come to us for free. Everything here exists to keep that merge cheap.

## Remotes

```bash
git remote add upstream https://github.com/pingdotgg/t3code.git   # once
```

`origin` is `libraos/next`. `upstream` is only fetched from, never pushed to.

## What we keep from upstream

Everything not listed below: the server, orchestration, providers and their adapters, checkpointing, the web, desktop and mobile clients, remote access, the build and release tooling, and upstream's rules in `AGENTS.md`. When in doubt, take upstream's version.

## What we change

Each change to an upstream file is small and listed, one line per file with the reason, in `agentd/patches/<issue>-<slug>.md`. `agentd/scripts/list-patches.sh` prints every upstream file we changed since the fork point with its line counts, so the size of the patch set is one command away. If that list grows, move code out of upstream files into our own.

By area:

- **Name and branding.** The product is LibraOS Next. No upstream name, icon or hosted service (app.t3.codes, T3 Connect, update feeds, stores) ships in our builds.
- **Product profile.** LibraOS Engine (agentd) is the authority for tasks, approvals and worker state; the app reads them from LibraOS Engine and keeps no copy of its own as the truth. The app has no model access and prefers no agent.
- **Hidden features.** Upstream features we do not offer are hidden behind the product profile, not deleted, so their code still merges cleanly.
  - **Scheduled tasks and app-managed agent delegation** (`packages/shared/src/agentdProductProfile.ts`) are off. LibraOS Engine owns background work. Next preserves saved schedule rows without running them; provider-native subagents, thread tools, and Labs Workflows remain separate.
  - **Browser cookie import** (`browserCookieImport` in `apps/web/src/productProfile.ts` and `apps/desktop/src/agentd/productProfile.ts`, #399) is off and its user guide removed. It reads another browser's whole cookie store, and for Chromium its key from the OS keyring, into the in-app browser that agents drive through MCP, so any agent there, including one misled by a page, is signed in as the person everywhere. That is another app's login state, which our builds do not read.
  - **Hosted relay (T3 Connect)** (`HOSTED_RELAY_ENABLED` in `packages/shared/src/hostedRelay.ts`, patch 85) is off, and with it every `publicConfig`. Sign-in, account pages, linking, the `connect` command (including `connect --for` host enrollment), startup adoption of an account's machines and the device approval notices neither show nor run. Our own relay (`apps/server/src/agentd/relay`, Settings → Phone, `libraos relay`) is separate and stays on. When upstream adds a T3 Connect entry point, gate it on `hasCloudPublicConfig()` or the flag.
  - **Desktop custom frontend** (`customFrontend` in `apps/desktop/src/agentd/productProfile.ts`, sync 2026-12-09) is off and its user guide removed. It loads another build of the interface, from a dev server or a folder, into the app window with the desktop bridge, and its pages, guide and terms are upstream's. The View menu offers no Use Custom Frontend…, a saved choice is not loaded at start, and the restore IPC is not registered; a leftover saved choice still shows Restore in the menu.
- **Nitro client.** `apps/mobile-nitro`, upstream's trial mobile client, does not ship: no workflow of ours builds or releases it (`release.yml` is desktop, `mobile.yml` is `apps/mobile`), and its hosted relay and sign-in defaults in `src/cloud/config.ts` are empty. Before it ships it needs the product profile, our branding, legal links and app links.
- **Our own code.** New code lives under `agentd/`, `apps/web/src/components/agentd/` and `apps/server/src/agentd/` where it can. Files that are ours alone never conflict.

See `agentd/patches/` for the current list.

## How often

Merge upstream at least once a week, and before starting any task that touches an upstream file we have patched. Small, frequent merges have small conflicts.

## How to merge

```bash
agentd/scripts/sync-upstream.sh --dry-run   # how far behind, and the files both sides changed
agentd/scripts/sync-upstream.sh             # merge into a new branch sync/upstream-<date>
```

The script fetches `upstream`, reports how many commits we are behind and ahead, and lists the files changed both by us and by upstream since the merge base: those are where conflicts and silent breakage come from. Without `--dry-run` it creates `sync/upstream-<date>` from the current commit and merges `upstream/main` into it. It never pushes and never touches `main`. `--dry-run` changes no branch, index or working tree; it only updates the `upstream/main` remote-tracking ref (`--no-fetch` skips even that).

After the merge: resolve conflicts, run `vp i`, run `vp run check:changed` and the tests near each conflicted file, then open a pull request from the sync branch to `main` once [the checks below](#before-merging-a-sync) pass. Merge it with a merge commit, not a squash, so the next merge base is upstream's commit.

## Resolving the usual conflicts

- **Ours** for the product name, the product profile and the hidden features: keep our lines, then re-apply them on top of upstream's new code if upstream moved the surrounding code.
- **Theirs** for everything else. If upstream rewrote code we patched, take theirs and redo our patch as a smaller change, then update its line in `agentd/patches/`.
- `pnpm-lock.yaml`: take upstream's, then run `vp i` to regenerate it.
- `AGENTS.md`: keep our own section at the top and take upstream's text for the rest.
- `README.md` is ours entirely; `LICENSE` is upstream's and never changes here.
- Translation catalogs (`*/i18n/translations/*.json`): take upstream's, then regenerate once with `vp run i18n:generate` and translate our keys.

## Before merging a sync

Every sync gets the full tests and a security check before its pull request merges.

- **Tests.** Run the whole `check-changed` with an hour and a half per step: `node scripts/check-changed.ts --timeout 5400 origin/main`. The default 900 seconds is too short for a sync's test step, which then never runs; it takes about an hour, as server test files run one at a time. Run each failing file on `main` too: a test that passes there and fails on the branch is the sync's to fix, in code first, in the test only where our patch changes the behaviour (record why in the sync's note).
- **Security.** Review what upstream changed since the merge base, and how the merge resolved it:
  - new process launches, shell use, and commands read from repository files (`t3.json`, project settings, manifests);
  - new RPC methods, HTTP routes and MCP tools, and the scope each one needs;
  - new outbound endpoints, telemetry or uploads (our builds contact no upstream hosted service by default and read no other app's login files);
  - file access outside the workspace, archive and XML parsing;
  - inbound webhooks, and URLs the server fetches for a client;
  - new dependencies, release-age exemptions and CI workflows;
  - upstream's own security fixes in the range, each still present after the merge.

  Note the result in the sync's `agentd/patches/sync-<date>.md`, and file what is left as issues.

## Versions

Our version is our own, in `apps/desktop/package.json` (a patched upstream file: keep ours in a sync). It started at `0.2.0`; minor for features, patch for fixes. The upstream base is the synced commit named above, not part of the version. Releases up to `0.1.10-agentd.8` were `<upstream version>-agentd.N`. A test build for other people is `x.y.z-preview.<yyyymmdd>.<n>`: the packager gives it no update feed, and the release workflow does not run for its tag.
