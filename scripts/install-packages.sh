#!/usr/bin/env bash
# Installs Ubuntu packages for a CI job within a time limit.
#   install-packages.sh playwright <browser>        prints the packages the locked Playwright needs for that browser
#   install-packages.sh key <package>...            prints the cache key of that set on this runner image
#   install-packages.sh install <dir> <package>...  installs the set from the .deb files in <dir>, downloading them there first when needed
# About 2 in 100 runners get 24 to 800 kB/s from their image's Ubuntu mirror instead of 12 to 86 MB/s, for minutes and
# without an error, and one such shard holds the whole run. apt gives up on a stalled connection, never on a slow one,
# so each mirror gets a time limit here and .github/actions/packages keeps the files between runs.
set -euo pipefail
command=$1; shift

root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
missing() { for name in "$@"; do [ "$(dpkg-query -W -f='${db:Status-Status}' "$name" 2>/dev/null)" = installed ] || printf '%s ' "$name"; done; }

# Playwright names its packages only to the package manager it calls, so the dry run gets one that writes them down.
playwright() {
  local bin; bin=$(mktemp -d)
  # shellcheck disable=SC2016 # The stand-in expands these when Playwright runs it.
  printf '#!/bin/sh\nfor word; do case "$word" in install | -*) ;; *) echo "$word" >> "$PACKAGE_LIST" ;; esac; done\n' > "$bin/apt-get"
  chmod +x "$bin/apt-get"
  PACKAGE_LIST="$bin/list" PATH="$bin:$PATH" npx playwright install-deps --dry-run "$1" >&2
  [ -s "$bin/list" ] || { echo "::error::Playwright named no packages for $1" >&2; exit 1; }
  cat "$bin/list"
}

key() { printf 'packages-%s-%s-%s-%s\n' "${ImageOS:-own}" "${ImageVersion:-none}" "$(uname -m)" "$(printf '%s\n' "$@" | sort -u | sha256sum | cut -c1-16)"; }

# With no package source, apt can use only these files and what is installed: this step never waits on a network.
from_files() {
  local files=("$dir"/*.deb)
  [ -e "${files[0]}" ] || return 1
  root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    -o Dir::Etc::sourcelist=/dev/null -o Dir::Etc::sourceparts=- "${files[@]}" || return 1
  [ -z "$(missing "$@")" ]
}

# download <seconds> <mirror, or "image" for the runner's own sources> <package>...
# Only downloads run under the limit: stopping apt while it unpacks would leave the runner half installed.
download() {
  local end=$((SECONDS + $1)) mirror=$2 options=(-o "Dir::Cache::archives=$dir/" -o Acquire::Languages=none) status=0; shift 2
  if [ "$mirror" != image ]; then
    local sources codename suite; sources=$(mktemp --suffix=.list); codename=$(sed -n 's/^VERSION_CODENAME=//p' /etc/os-release)
    for suite in "$codename" "$codename-updates" "$codename-security"; do echo "deb $mirror $suite main universe"; done > "$sources"
    chmod 644 "$sources"
    options+=(-o "Dir::Etc::sourcelist=$sources" -o Dir::Etc::sourceparts=-)
  fi
  root mkdir -p "$dir/partial"
  root timeout --kill-after=10 "$((end - SECONDS))" apt-get "${options[@]}" update &&
    root timeout --kill-after=10 "$((end > SECONDS ? end - SECONDS : 1))" apt-get "${options[@]}" install -y --no-install-recommends --download-only "$@" || status=$?
  root chown -R "$(id -u):$(id -g)" "$dir"
  return "$status"
}

install() {
  dir=$1; shift
  local started=$SECONDS try limit mirror status
  if [ -z "$(missing "$@")" ]; then echo "Packages: every one is on this runner already"; return; fi
  if from_files "$@"; then report "from the cache"; return; fi
  # A healthy mirror needs 5 to 20 s here. The last try has room for the largest set at all but the slowest speed seen.
  for try in "60 image" "120 http://archive.ubuntu.com/ubuntu" "600 image"; do
    read -r limit mirror <<< "$try"
    status=0; download "$limit" "$mirror" "$@" || status=$?
    if [ "$status" -eq 0 ] && from_files "$@"; then report "from the $mirror mirror"; return; fi
    if [ "$status" -eq 124 ]; then echo "::warning::Packages: the $mirror mirror was too slow, stopped after $limit s"
    else echo "::warning::Packages: the install from the $mirror mirror failed, apt's reason is above"; fi
  done
  echo "::error::Packages not installed, apt's reason is above. Still missing: $(missing "$@")"
  return 1
}
report() { root rm -rf "$dir/partial" "$dir/lock"; echo "Packages: $((SECONDS - started)) s, $1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

"$command" "$@"
