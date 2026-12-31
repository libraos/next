#!/bin/sh
# Installs the LibraOS Next CLI from a release archive on a mirror. Needs only sh, tar,
# sha256sum or shasum, and curl or wget; no Node, npm, or compiler. This build has
# no default release source, so T3CODE_RELEASE_BASE_URL and T3CODE_VERSION are required.
#
#   T3CODE_RELEASE_BASE_URL=https://mirror.example/t3 T3CODE_VERSION=1.2.3 sh install.sh
#
# Environment:
#   T3CODE_VERSION           exact version to install (required)
#   T3CODE_HOME              T3 home directory (default: ~/.t3)
#   T3CODE_INSTALL_BIN_DIR   where `libraos` and its other names go (default: ~/.local/bin)
#   T3CODE_RELEASE_BASE_URL  mirror laid out as releases/download (required)
#
# The archive is unpacked into $T3CODE_HOME/runtime/versions/<version>, the
# same layout `libraos service install` uses, so the service reuses this download
# instead of fetching the release again.
set -eu

base_url="${T3CODE_RELEASE_BASE_URL:-}"
t3_home="${T3CODE_HOME:-$HOME/.t3}"
case "$t3_home" in
  /*) ;;
  *)
    # Preserve cwd's trailing newlines; trim only pwd's newline and the sentinel.
    t3_cwd="$(pwd -P && printf .)"
    t3_home="${t3_cwd%??}/$t3_home"
    ;;
esac
bin_dir="${T3CODE_INSTALL_BIN_DIR:-$HOME/.local/bin}"
# Trailing slashes would put `//` in the paths the launcher guard compares.
while [ "${t3_home%/}" != "$t3_home" ] && [ "$t3_home" != / ]; do t3_home="${t3_home%/}"; done
while [ "${bin_dir%/}" != "$bin_dir" ] && [ "$bin_dir" != / ]; do bin_dir="${bin_dir%/}"; done
# Absolute, so the PATH hint never adds a folder that changes with the working directory.
case "$bin_dir" in /*) ;; *) bin_dir="$PWD/$bin_dir" ;; esac

fail() {
  printf '\nlibraos install: %s\n' "$1" >&2
  exit 1
}

# ANSI stays on stderr, so `curl ... | sh` still gets progress.
interactive=false
if [ -t 2 ] && [ "${TERM:-}" != dumb ]; then interactive=true; fi
reset= bold= muted= accent= green=
if "$interactive" && [ -z "${NO_COLOR:-}" ]; then
  reset="$(printf '\033[0m')"; bold="$(printf '\033[1m')"
  muted="$(printf '\033[2m')"; accent="$(printf '\033[94m')"; green="$(printf '\033[32m')"
fi
step() {
  if "$interactive"; then printf '\r\033[2K  %s%s%s' "$muted" "$1" "$reset" >&2
  else printf '  %s\n' "$1" >&2; fi
}
if "$interactive"; then
  printf '\n  %sLibraOS Next%s\n  %sCLI installer%s\n\n' "$bold" "$reset" "$muted" "$reset" >&2
fi
step "Finding your release..."

# Sleeps 1, 2, then 4 s before retrying a 408, 429, 5xx, or network error. Not curl
# --retry: older curl waits out any Retry-After, however long.
backoff() {
  case "$1" in 408 | 429) ;; 4??) return 1 ;; esac
  [ "$2" -lt 4 ] && sleep "$((1 << ($2 - 1)))"
}

# Exit 44 on a 404 so callers can tell "no such asset" from a network failure.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    attempt=1
    while :; do
      code=0; status="$(curl -sSL -H "Accept: ${3:-*/*}" -w '%{http_code}' "$1" -o "$2")" || code=$?
      case "$code:$status" in 0:2??) break ;; esac
      backoff "$status" "$attempt" || break
      attempt=$((attempt + 1))
    done
    [ "$code" -eq 0 ] || return 1
    case "$status" in
      2??) return 0 ;;
      404) return 44 ;;
      *) printf 'GET %s returned HTTP %s\n' "$1" "$status" >&2; return 1 ;;
    esac
  elif command -v wget >/dev/null 2>&1; then
    wget -q --server-response --header="Accept: ${3:-*/*}" "$1" -O "$2" 2>"$2.headers" && rm -f "$2.headers" && return 0
    if grep -q ' 404 ' "$2.headers" 2>/dev/null; then rm -f "$2.headers"; return 44; fi
    cat "$2.headers" >&2; rm -f "$2.headers"; return 1
  else
    fail "curl or wget is required"
  fi
}

mb() {
  tenths=$((($1 * 10 + 524288) / 1048576))
  printf '%s.%s' "$((tenths / 10))" "$((tenths % 10))"
}
download_start() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL -w '%{http_code}' -D "$2.headers" "$1" -o "$2" >"$2.status" 2>"$2.errors" &
  else
    wget -q --server-response "$1" -O "$2" 2>"$2.headers" &
  fi
  download_pid=$!
}
# Reaps the finished download, then restarts it if curl hit a transient error.
download_retry() {
  result=0; wait "$download_pid" || result=$?
  download_pid=
  [ "$result" -ne 0 ] && [ -f "$2.status" ] && backoff "$(cat "$2.status")" "$attempt" || return 1
  attempt=$((attempt + 1))
  download_start "$1" "$2"
}
# Poll the file written by the downloader; no progress-output parsing or extra request.
download() {
  if ! "$interactive"; then fetch "$1" "$2"; return; fi
  attempt=1
  download_start "$1" "$2"
  previous=-1
  cr="$(printf '\r')"
  while kill -0 "$download_pid" 2>/dev/null || download_retry "$1" "$2"; do
    bytes=0; total=0
    if [ -f "$2" ]; then bytes="$(wc -c < "$2")"; fi
    if [ -f "$2.headers" ]; then
      while read -r key value; do
        case "$key" in
          HTTP/*) total=0 ;;
          [Cc]ontent-[Ll]ength:) total="${value%"$cr"}" ;;
        esac
      done < "$2.headers"
    fi
    case "$total" in ''|*[!0-9]*) total=0 ;; esac
    if [ "$bytes" -ne "$previous" ]; then
      if [ "$total" -gt 0 ]; then
        percent=$((bytes * 100 / total)); [ "$percent" -le 100 ] || percent=100
        filled=$((percent * 32 / 100)); bar=; rest=; n=0
        while [ "$n" -lt 32 ]; do
          if [ "$n" -lt "$filled" ]; then bar="${bar}■"; else rest="${rest}·"; fi
          n=$((n + 1))
        done
        printf '\r\033[2K  %s%s%s%s%s %3d%%  %s%s / %s MB%s' "$accent" "$bar" "$reset$muted" "$rest" "$reset" "$percent" "$muted" "$(mb "$bytes")" "$(mb "$total")" "$reset" >&2
      else
        printf '\r\033[2K  %sDownloading%s  %s MB' "$muted" "$reset" "$(mb "$bytes")" >&2
      fi
      previous="$bytes"
    fi
    sleep 0.1
  done
  if [ "$result" -ne 0 ]; then
    printf '\n' >&2
    if [ -f "$2.errors" ]; then cat "$2.errors" >&2; else cat "$2.headers" >&2; fi
    return "$result"
  fi
  size="$(mb "$(wc -c < "$2")")"
  printf '\r\033[2K  %s■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■%s 100%%  %s%s / %s MB%s\n' "$accent" "$reset" "$muted" "$size" "$size" "$reset" >&2
  rm -f "$2.headers" "$2.errors" "$2.status"
}

case "$(uname -s)" in
  Darwin) platform="darwin" ;;
  Linux) platform="linux" ;;
  *) fail "unsupported operating system $(uname -s); use the desktop app" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch="arm64" ;;
  x86_64 | amd64) arch="x64" ;;
  *) fail "unsupported architecture $(uname -m)" ;;
esac
if [ "${platform}-${arch}" = darwin-x64 ]; then
  fail "there is no libraos CLI for Intel Macs. Use the desktop app, or run a server from source."
fi
command -v tar >/dev/null 2>&1 || fail "tar is required"
if command -v sha256sum >/dev/null 2>&1; then
  checksum() { sha256sum < "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  checksum() { shasum -a 256 < "$1" | cut -d' ' -f1; }
else
  fail "sha256sum or shasum is required"
fi

channel="${T3CODE_CHANNEL:-stable}"
version="${T3CODE_VERSION:-}"
[ -n "$base_url" ] || fail "this build has no release source; set T3CODE_RELEASE_BASE_URL to a release mirror"
[ -n "$version" ] || fail "set T3CODE_VERSION to the exact version to install"
case "$version" in
  *-preview.*)
    printf '%s\n' \
      "LibraOS Next ${version} is a preview build." \
      "  Preview builds are cut by maintainers from unreleased branches to exercise the release" \
      "  pipeline. They can be broken, receive no fixes, and are never offered as updates." \
      "  Set T3CODE_CHANNEL=stable (the default) for a supported build." >&2
    if [ "$channel" != "preview" ] && [ -z "${T3CODE_VERSION:-}" ]; then
      fail "refusing a preview build that was not explicitly requested"
    fi
    ;;
esac

stem="libraos-next-${version}-${platform}-${arch}"
archive="${stem}.tar.gz"
versions_dir="${t3_home}/runtime/versions"
target_dir="${versions_dir}/${version}"

if [ -f "${target_dir}/t3" ] && [ -x "${target_dir}/t3" ] &&
  [ -f "${target_dir}/.install-complete" ] && [ "$(cat "${target_dir}/.install-complete")" = "$version" ]; then
  step "Version ${version} is already downloaded."
else
  mkdir -p "$versions_dir"
  staging="$(mktemp -d "${versions_dir}/.staging-XXXXXX")"
  download_pid=
  trap '[ -z "$download_pid" ] || { kill "$download_pid" 2>/dev/null || true; wait "$download_pid" 2>/dev/null || true; }; rm -rf "$staging"' EXIT
  trap 'printf "\n" >&2; exit 130' INT
  trap 'printf "\n" >&2; exit 143' TERM

  if "$interactive"; then printf '\r\033[2K' >&2; fi
  printf '  %sInstalling%s LibraOS Next %s%s%s\n\n' "$muted" "$reset" "$bold" "$version" "$reset" >&2
  step "Downloading..."
  fetch_status=0
  fetch "${base_url}/v${version}/SHA256SUMS" "${staging}/SHA256SUMS" || fetch_status=$?
  if [ "$fetch_status" -eq 44 ]; then
    fail "LibraOS Next ${version} has no release archive for ${platform}-${arch}"
  elif [ "$fetch_status" -ne 0 ]; then
    fail "could not download the release checksums"
  fi
  expected="$(grep " \*\{0,1\}${archive}\$" "${staging}/SHA256SUMS" | cut -d' ' -f1)"
  [ -n "$expected" ] || fail "LibraOS Next ${version} has no release archive for ${platform}-${arch}"
  download "${base_url}/v${version}/${archive}" "${staging}/${archive}" || fail "could not download ${archive}"

  step "Verifying the download..."
  actual="$(checksum "${staging}/${archive}")"
  [ "$actual" = "$expected" ] || fail "checksum mismatch for ${archive}"

  step "Extracting LibraOS Next..."
  tar -xzf "${staging}/${archive}" -C "$staging" --strip-components=1
  rm -f "${staging}/${archive}" "${staging}/SHA256SUMS"
  "${staging}/t3" --version >/dev/null || fail "the downloaded executable does not run"
  printf '%s\n' "$version" > "${staging}/.install-complete"

  rm -rf "$target_dir"
  mv "$staging" "$target_dir"
  # When a concurrent install published first, mv moved this copy inside it; keep only theirs.
  rm -rf "${target_dir}/${staging##*/}"
  trap - EXIT
fi

step "Setting up the libraos command..."
mkdir -p "$bin_dir"
# Exec by absolute path: through a symlink, argv0 is the link, and the Cursor SDK looks for its
# helpers beside it. libraos update and libraos install write the same script.
nl='
'
launcher_head="#!/bin/sh${nl}exec '"
launcher_tail="' \"\$@\"${nl}"
# The x keeps a trailing newline in the path through command substitution.
launcher_script() {
  quoted="$(printf '%sx' "$1" | sed "s/'/'\\\\''/g")"
  printf '%s%s%s' "$launcher_head" "${quoted%x}" "$launcher_tail"
}
# The executable an unedited launcher script at $1 runs; a user's own wrapper prints nothing.
script_t3() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le 4096 ] || return 0
  contents="$(cat "$1"; printf x)"
  contents="${contents%x}"
  case "$contents" in "$launcher_head"*"$launcher_tail") ;; *) return 0 ;; esac
  quoted="${contents#"$launcher_head"}"
  unquoted="$(printf '%sx' "${quoted%"$launcher_tail"}" | sed "s/'\\\\''/'/g")"
  unquoted="${unquoted%x}"
  [ -n "$unquoted" ] && [ "$(launcher_script "$unquoted"; printf x)" = "${contents}x" ] && printf '%s' "$unquoted"
  return 0
}
# Replace only this home's own launchers: into its versions, or the desktop app's launcher.
# Anything else (a user's script, a copied binary) belongs to someone else.
# Exactly <versions>/<version>/t3 ($1 under $2), never another program inside a version.
version_t3() {
  case "$1" in "$2"/*) ;; *) return 1 ;; esac
  case "${1#"$2"/}" in */*/*) return 1 ;; */t3) return 0 ;; *) return 1 ;; esac
}
# $1 is what the entry runs, as it is written there.
runs_version() {
  existing="$1"
  [ -n "$existing" ] || return 1
  # Through a symlinked T3 home the path names the alias; resolve its folder to compare.
  existing_dir="$(CDPATH='' cd -P -- "$(dirname -- "$existing")" 2>/dev/null && pwd || true)"
  # The text alone counts only without . or .. segments (a pruned version leaves a dangling path).
  case "$existing" in
    */./* | */../* | */. | */..) ;;
    *)
      if version_t3 "$existing" "$versions_dir" || version_t3 "$existing" "$real_versions_dir"; then
        return 0
      fi
      ;;
  esac
  [ -n "$existing_dir" ] && version_t3 "${existing_dir}/${existing##*/}" "$real_versions_dir"
}
runs_this_home() { runs_version "$1" || [ "$1" = "${t3_home}/bin/t3" ]; }
# Before libraos, t3 was the managed launcher: this script, or a link into the versions.
legacy_t3() {
  if [ ! -L "$1" ]; then script_t3 "$1"; return; fi
  link_text="$(readlink "$1" 2>/dev/null || true)"
  case "$link_text" in /*) ;; *) link_text="${bin_dir}/${link_text}" ;; esac
  printf '%s' "$link_text"
}
real_versions_dir="$(CDPATH='' cd -P -- "$versions_dir" && pwd)"
managed=libraos
launcher="${bin_dir}/libraos"
created=true
if [ -e "$launcher" ] || [ -L "$launcher" ]; then
  created=false
  # The install never writes libraos as a link, so a link is someone else's.
  if [ -L "$launcher" ] || ! runs_this_home "$(script_t3 "$launcher")"; then
    # An install from before libraos keeps its t3, so it never stops updating. The desktop app's t3
    # is no such install.
    runs_version "$(legacy_t3 "${bin_dir}/t3")" ||
      fail "another libraos is already at ${launcher}, so no command was changed. Set T3CODE_INSTALL_BIN_DIR to another folder and run this again, or run ${target_dir}/t3 directly."
    managed=t3
    other_libraos="$launcher"
    launcher="${bin_dir}/t3"
  fi
fi
# Recorded first: pruning keeps what this launcher points at, and a background service cannot see
# bin_dir otherwise.
recorded="$(CDPATH='' cd -P -- "$bin_dir" && pwd)/${managed}"
launchers="${t3_home}/runtime/launchers"
if ! grep -qxF "$recorded" "$launchers" 2>/dev/null; then
  # An append that was cut short leaves a last line without its end.
  line_end=
  if [ -s "$launchers" ] && [ -n "$(tail -c 1 "$launchers" 2>/dev/null)" ]; then line_end="$nl"; fi
  { printf '%s%s\n' "$line_end" "$recorded" >> "$launchers"; } 2>/dev/null ||
    fail "could not write ${launchers}, so no command was changed. Fix that and run this again."
fi
launcher_tmp="$(mktemp "${bin_dir}/.t3.XXXXXX")"
trap 'rm -f "$launcher_tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
launcher_script "${target_dir}/t3" > "$launcher_tmp"
chmod 755 "$launcher_tmp"
# An empty spot is hard-linked without -f, so a file that appears after the check above is kept.
if "$created"; then
  ln "$launcher_tmp" "$launcher" || fail "could not write ${launcher}; something else was created there."
else
  # Known race, accepted: a file written here after the ownership check above is overwritten.
  mv -f "$launcher_tmp" "$launcher"
fi
rm -f "$launcher_tmp"
trap - EXIT
if "$interactive"; then printf '\r\033[2K' >&2; fi
# The other names are links to libraos and nothing else, so an update never touches them.
link_names="lnext libraos-next t3"
if [ "$managed" = t3 ]; then
  link_names=
  printf "  The libraos at %s belongs to something else, so this install's command stays t3, at %s.\n" "$other_libraos" "$launcher" >&2
fi
for name in $link_names; do
  link="${bin_dir}/${name}"
  if [ ! -e "$link" ] && [ ! -L "$link" ]; then
    ln -s libraos "$link" || printf '  Could not create %s.\n' "$link" >&2
  elif [ -L "$link" ] && [ "$(readlink "$link"; printf x)" = "libraos${nl}x" ]; then
    :
  elif [ "$name" = t3 ] && runs_this_home "$(legacy_t3 "$link")"; then
    # Staged, so t3 always runs something.
    { link_tmp="$(mktemp -d "${bin_dir}/.t3.XXXXXX")" && ln -s libraos "${link_tmp}/t3" &&
      mv -f "${link_tmp}/t3" "$link" && rmdir "$link_tmp"; } ||
      printf '  Could not turn %s into a link to libraos.\n' "$link" >&2
  else
    printf '  Skipped %s: another %s is already at %s, so it was left as it is.\n' "$name" "$name" "$link" >&2
  fi
done
printf '  %sInstalled LibraOS Next %s%s\n\n' "$green" "$version" "$reset" >&2
# The folder a shell reads its startup file from: $1 when set and safe to paste, else $2 when
# unset. A set but unsafe folder prints nothing, since the default would never be read.
read_from() {
  case "$1" in
    "") printf '%s' "$2" ;;
    /*) case "$1" in *[!A-Za-z0-9_./-]*) ;; *) printf '%s' "$1" ;; esac ;;
  esac
}
# A command to paste for zsh, Linux bash, or fish, like `libraos install` prints. macOS bash reads only
# one of several startup files, so no single file is safe to change there.
path_command=
path_rest="$bin_dir"
path_prefix=
case "$bin_dir" in "$HOME"/*) path_rest="${bin_dir#"$HOME"}" path_prefix='$HOME' ;; esac
case "$path_rest" in *[!A-Za-z0-9_./-]*) path_rest= ;; esac
if [ -n "$path_rest" ]; then
  # Last on PATH, so it never shadows another libraos.
  path_line="export PATH=\"\$PATH:${path_prefix}${path_rest}\""
  shell_name="${SHELL:-}"
  case "${shell_name##*/}" in
    zsh)
      # zsh reads .zshrc from ZDOTDIR when it is set; ~/.zshrc would never be read then.
      zsh_dir="$(read_from "${ZDOTDIR:-}" '~')"
      [ -z "$zsh_dir" ] || path_command="printf '\\n%s\\n' '${path_line}' >> ${zsh_dir}/.zshrc" ;;
    bash) [ "$platform" = darwin ] || path_command="printf '\\n%s\\n' '${path_line}' >> ~/.bashrc" ;;
    fish)
      # --path changes $PATH itself; fish_user_paths would go ahead of the system folders.
      config_dir="$(read_from "${XDG_CONFIG_HOME:-}" '~/.config')"
      fish_dir="${config_dir}/fish"
      [ -z "$config_dir" ] || path_command="mkdir -p ${fish_dir} && printf '\\n%s\\n' 'fish_add_path --append --path ${path_prefix}${path_rest}' >> ${fish_dir}/config.fish" ;;
  esac
fi
# Another command of this name earlier on PATH runs instead; the PATH command adds this folder last.
# A PATH entry with a trailing slash gives `dir//libraos`.
first_command="$(command -v "$managed" 2>/dev/null | tr -s / || true)"
case "$first_command" in "" | "$launcher") first_command= ;; esac
shown="$(printf '%sx' "$launcher" | sed "s/'/'\\\\''/g")"
shown="'${shown%x}'"
if [ -n "$first_command" ]; then
  printf '  Another %s at %s runs first, so run %s%s%s to use this one.\n\n' "$managed" "$first_command" "$bold" "$shown" "$reset"
else
  case ":${PATH}:" in
    *":${bin_dir}:"* | *":${bin_dir}/:"*)
      if "$created"; then
        # The calling shell may remember another libraos from before this one was here.
        printf '  Run %s%s%s to use LibraOS Next here. In a new terminal, run %slibraos%s, or %slibraos up%s to use it from your other devices.\n\n' "$bold" "$shown" "$reset" "$bold" "$reset" "$bold" "$reset"
      else
        printf '  Run %s%s%s to use LibraOS Next here, or %s%s up%s to use it from your other devices.\n\n' "$bold" "$managed" "$reset" "$bold" "$managed" "$reset"
      fi
      ;;
    *)
      if [ -n "$path_command" ]; then
        printf '  %s is not on your PATH yet. Add it with:\n\n    %s\n\n  Then open a new terminal and run %s%s%s.\n\n' "$bin_dir" "$path_command" "$bold" "$managed" "$reset"
      else
        printf '  Add %s to your PATH, then run %s%s%s.\n\n' "$bin_dir" "$bold" "$managed" "$reset"
      fi
      ;;
  esac
fi
