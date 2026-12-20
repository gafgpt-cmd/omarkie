#!/usr/bin/env bash
# Installs a pinned official rclone release (linux amd64), checked against its published sha256. Usage: install-rclone.sh [bin dir, default /usr/local/bin]
# Bump: version and sha256 both come from https://github.com/rclone/rclone/releases/download/v<version>/SHA256SUMS. Drive sync needs 1.66 or newer.
set -euo pipefail
version=1.76.1
sha256=76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31
target=${1:-/usr/local/bin}
work=$(mktemp -d)
zip="$work/rclone.zip"
curl --fail --location --silent --show-error --retry 3 --retry-all-errors --connect-timeout 30 --max-time 300 \
  "https://github.com/rclone/rclone/releases/download/v${version}/rclone-v${version}-linux-amd64.zip" --output "$zip"
echo "$sha256  $zip" | sha256sum --check --strict
unzip -q -j "$zip" "rclone-v${version}-linux-amd64/rclone" -d "$work"
if [[ -w "$target" ]]; then install -m 0755 "$work/rclone" "$target/rclone"; else sudo install -m 0755 "$work/rclone" "$target/rclone"; fi
# sed reads the whole version report: head exits after one line, and under pipefail the writer it cut off (SIGPIPE, 141) fails the step.
"$target/rclone" version | sed -n 1p
