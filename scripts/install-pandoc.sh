#!/usr/bin/env bash
# Installs the latest jgm/pandoc amd64 .deb, verified against the release asset digest published by the GitHub API. Needs GH_TOKEN and node.
set -euo pipefail
asset=$(curl --fail --location --silent --show-error --retry 3 --retry-all-errors --connect-timeout 30 --max-time 60 \
  --header "Authorization: Bearer ${GH_TOKEN:?GH_TOKEN is required}" --header "Accept: application/vnd.github+json" \
  https://api.github.com/repos/jgm/pandoc/releases/latest \
  | node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { const a = JSON.parse(s).assets.find(a => a.name.endsWith("-amd64.deb")); if (a) console.log(a.browser_download_url + " " + (a.digest ?? "")); });')
read -r url digest <<< "$asset"
[[ -n "${url:-}" ]] || { echo "No amd64 .deb asset in the latest Pandoc release" >&2; exit 1; }
[[ "${digest:-}" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Missing sha256 digest for $url" >&2; exit 1; }
deb="$(mktemp -d)/pandoc.deb"
curl --fail --location --silent --show-error --retry 3 --retry-all-errors --connect-timeout 30 --max-time 300 "$url" --output "$deb"
echo "${digest#sha256:}  $deb" | sha256sum --check --strict
if [[ $(id -u) -eq 0 ]]; then apt-get install -y "$deb"; else sudo apt-get install -y "$deb"; fi
# sed reads the whole version report: head exits after one line, and under pipefail the writer it cut off (SIGPIPE, 141) fails the step.
pandoc --version | sed -n 1p
