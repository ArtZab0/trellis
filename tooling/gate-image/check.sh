#!/usr/bin/env bash
# Builds the gate image and asserts the tool versions match the pins in the Dockerfile.
# Usage: tooling/gate-image/check.sh [image-tag]   (extra build flags via BUILD_FLAGS)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tag="${1:-trellis-gate:local}"
pin() { sed -n "s/^ARG $1=//p" "$here/Dockerfile"; }

# shellcheck disable=SC2086
docker build ${BUILD_FLAGS:-} -t "$tag" "$here" >&2

fail=0
expect() {
  local name="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then echo "ok   $name $got"; else echo "FAIL $name want=$want got=$got"; fail=1; fi
}
expect node "$(pin NODE_VERSION)" "$(docker run --rm "$tag" node --version | sed 's/^v//')"
expect pnpm "$(pin PNPM_VERSION)" "$(docker run --rm "$tag" pnpm --version)"
expect semgrep "$(sed -n 's/^semgrep==\([0-9.]*\).*/\1/p' "$here/requirements.txt")" "$(docker run --rm "$tag" semgrep --version | head -1)"
expect pnpm-pkg "$(sed -n 's/.*"packageManager": "pnpm@\([^"]*\)".*/\1/p' "$here/../../package.json")" "$(pin PNPM_VERSION)"
expect nvmrc "$(tr -d '[:space:]' < "$here/../../.nvmrc")" "$(pin NODE_VERSION)"
exit "$fail"
