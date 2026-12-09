#!/usr/bin/env bash
# Fails unless the LibraOS Engine binary given has every `workspace` subcommand LibraOS Next runs
# (apps/server/src/agentd), so a release never bundles an Engine its Workspaces page can't start a
# task, show one or set a credential with. Usage: agentd/scripts/engine-workspace-commands.sh ENGINE
set -euo pipefail

engine=${1:?usage: $0 ENGINE}
# An empty root of its own: --help reads none, and nothing here may touch a real one.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT

missing=()
for sub in open list stop wake rm dash ssh tasks task new set check defaults credential; do
  if ! out=$(LIBRAOS_CORE_ROOT=$root AGENTD_ROOT=$root "$engine" workspace "$sub" --help </dev/null 2>&1) ||
    grep -q "unknown command" <<<"$out"; then
    missing+=("workspace $sub")
  fi
done

if [ ${#missing[@]} -gt 0 ]; then
  list=$(printf '%s, ' "${missing[@]}")
  echo "::error::$engine lacks commands LibraOS Next's Workspaces page runs: ${list%, }. Bundle a newer libraos/engine release (the agentd_release input or vars.AGENTD_RELEASE)." >&2
  exit 1
fi
echo "$engine has every workspace command LibraOS Next runs"
