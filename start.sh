#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
exec node ./bin/lc-harness.mjs --workspace "$PWD" --open
